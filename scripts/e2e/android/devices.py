"""Own the stock-image guests, ADB server, and transports. No attach-to-device mode."""
from contextlib import ExitStack, contextmanager
import os
from pathlib import Path
import re
import secrets
import signal
import socket
import subprocess as sp
import time
from journey import Fail, APP

WIN=os.name=='nt'

def inventory(listing, allowed):
    lines = listing.splitlines()
    expected = {f'emulator-{port}' for port in allowed}
    if not lines or lines[0] != 'List of devices attached' or any(
            row.split()[0] not in expected for row in lines[1:] if row.strip()):
        raise Fail('unexpected transport on private ADB server')


def select_transport(listing, port):
    if port%2 or not 5590<=port<=5680: raise Fail('not a private console port')
    rows=[line.split() for line in listing.splitlines() if line.startswith(f'emulator-{port} ' ) or line.startswith(f'emulator-{port}\t')]
    if len(rows)!=1 or len(rows[0])<3 or rows[0][1]!='device': raise Fail('owned emulator not online')
    ids=[x.split(':')[1] for x in rows[0] if re.fullmatch(r'transport_id:[1-9]\d*',x)]
    if len(ids)!=1 or listing.split().count('transport_id:'+ids[0])!=1: raise Fail('no unique transport id')
    return ids[0]

def bound(port=0):
    s=socket.socket()
    try:
        if WIN: s.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        s.bind(('127.0.0.1',port)); return s
    except BaseException: s.close(); raise

def console_port(used):
    for port in secrets.SystemRandom().sample(range(5590,5682,2),46):
        if port in used: continue
        try:
            with bound(port),bound(port+1): return port
        except OSError: pass
    raise Fail('no free console pair')

def environment(root,sdk,server):
    env={k:v for k,v in os.environ.items() if k.upper() in ('SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','LANG','SYSTEMDRIVE','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE')}
    for key,d in {'HOME':'home','USERPROFILE':'home','ANDROID_SDK_HOME':'home','ANDROID_USER_HOME':'home/.android','ANDROID_EMULATOR_HOME':'home/.android','ANDROID_AVD_HOME':'avd','APPDATA':'roaming','LOCALAPPDATA':'local','TEMP':'tmp','TMP':'tmp','TMPDIR':'tmp','XDG_CACHE_HOME':'cache','XDG_CONFIG_HOME':'config','XDG_DATA_HOME':'data','XDG_RUNTIME_DIR':'runtime'}.items():
        p=root/d; p.mkdir(mode=0o700,parents=True,exist_ok=True); env[key]=str(p)
    env.update(PATH=os.pathsep.join(map(str,[sdk/'platform-tools',sdk/'emulator',Path(os.environ['SYSTEMROOT'])/'System32' if WIN else Path('/usr/bin')])),ANDROID_HOME=str(sdk),ANDROID_SDK_ROOT=str(sdk),ANDROID_ADB_SERVER_PORT=str(server),ADB_SERVER_SOCKET=f'tcp:127.0.0.1:{server}',ADB_MDNS_AUTO_CONNECT='0',ADB_LOCAL_TRANSPORT_MAX_PORT='1',ANDROID_EMULATOR_USE_SYSTEM_LIBS='1',QT_QPA_PLATFORM='offscreen')
    return env

@contextmanager
def child(argv,env,root,tag):
    # A kill-on-close job/process group also owns the emulator's qemu child.
    job=None
    if WIN:
        import ctypes as C
        from ctypes import wintypes as W
        k=C.WinDLL('kernel32',use_last_error=True); k.CreateJobObjectW.restype=W.HANDLE
        job=k.CreateJobObjectW(None,None)
        # JOBOBJECT_EXTENDED_LIMIT_INFORMATION: BasicLimitInformation.LimitFlags is at offset 16.
        limits=C.create_string_buffer(144 if C.sizeof(C.c_void_p)==8 else 112)
        C.c_uint32.from_buffer(limits,16).value=0x2000
        if not job or not k.SetInformationJobObject(W.HANDLE(job),9,limits,len(limits)): raise Fail('cannot establish private process job')
    try:
        with (root/(tag+'.log')).open('wb') as log:
            p=sp.Popen(list(map(str,argv)),env=env,cwd=root,stdin=sp.DEVNULL,stdout=log,stderr=log,start_new_session=not WIN,creationflags=(4|sp.CREATE_NO_WINDOW) if WIN else 0)
            try:
                if WIN:
                    if not k.AssignProcessToJobObject(W.HANDLE(job),W.HANDLE(p._handle)) or C.WinDLL('ntdll').NtResumeProcess(W.HANDLE(p._handle))!=0: raise Fail('cannot own process tree')
                yield p
            finally:
                if WIN:
                    k.TerminateJobObject(W.HANDLE(job),1)
                    if p.poll() is None: p.kill()
                else:
                    try: os.killpg(p.pid,signal.SIGKILL)
                    except ProcessLookupError: pass
                p.wait(timeout=15)
    finally:
        if WIN and job: k.CloseHandle(W.HANDLE(job))

class CommandFailed(Fail):
    pass


def booted(device, name):
    try:
        if device.cmd('shell', 'getprop', 'sys.boot_completed') != '1':
            return False
        guest = device.cmd('shell', 'getprop', 'ro.boot.qemu.avd_name')
    except CommandFailed:
        # adbd can be listed online before its shell is available. No mutations yet.
        return False
    if guest != name:
        raise Fail('boot identity mismatch')
    return True


def check_cmd(args,env,root,what,timeout=25):
    res=sp.run(list(map(str,args)),env=env,cwd=root,stdin=sp.DEVNULL,stdout=sp.PIPE,stderr=sp.PIPE,timeout=timeout)
    if res.returncode: raise CommandFailed(what+' exited '+str(res.returncode))
    return res.stdout.decode('utf-8','replace').strip()

class Device:
    def __init__(self,base,env,root,server,emulator,transport):
        self.args=[*base,'-t',transport]; self.env,self.root,self.server,self.emulator=env,root,server,emulator
    def cmd(self,*args):
        if self.server.poll() is not None or self.emulator.poll() is not None: raise Fail('owned device or ADB server stopped')
        return check_cmd([*self.args,*args],self.env,self.root,'transport '+args[0],90 if args[0]=='install' else 25)
    def install(self,apk,hostport):
        if self.cmd('shell','pm','list','packages',APP): raise Fail('expected clean image; refusing reinstall')
        self.cmd('shell','input','keyevent','224'); self.cmd('shell','wm','dismiss-keyguard')
        if 'Success' not in self.cmd('install',str(apk)): raise Fail('APK installation not confirmed')
        self.cmd('reverse','--no-rebind','tcp:18880','tcp:'+str(hostport))
        if 'Error' in self.cmd('shell','am','start','-W','-n',APP+'/.MainActivity'): raise Fail('activity did not launch')

@contextmanager
def devices(root,sdk,image,roles):
    suffix='.exe' if WIN else ''; emulator=sdk/'emulator'/('emulator'+suffix); adb=sdk/'platform-tools'/('adb'+suffix)
    if not re.fullmatch(r'android-[0-9]+(?:\.[0-9]+)?/(?:default|google_apis|google_apis_playstore)/x86_64',image): raise Fail('not a stock SDK image selector')
    sysdir=sdk/'system-images'/image
    if not all(p.is_file() for p in (emulator,adb,sysdir/'system.img',sysdir/'ramdisk.img')): raise Fail('missing SDK emulator, adb or stock image')
    with bound() as sock: port=sock.getsockname()[1]
    env=environment(root,sdk,port); sleeper=lambda: time.sleep(.4)
    base=[str(adb),'-H','127.0.0.1','-P',str(port)]
    with ExitStack() as stack:
        server=stack.enter_context(child([adb,'-L',f'tcp:localhost:{port}','--one-device','d5-no-usb-'+secrets.token_hex(8),'server','nodaemon'],env,root,'adb'))
        end=time.monotonic()+12
        while time.monotonic()<end:
            if server.poll() is not None: raise Fail('private ADB server failed')
            try:
                with socket.create_connection(('127.0.0.1',port),timeout=.3): break
            except OSError: sleeper()
        else: raise Fail('private ADB not listening')
        def listing():
            if server.poll() is not None: raise Fail('private ADB exited')
            return check_cmd([*base,'devices','-l'],env,root,'private ADB inventory')
        if listing().splitlines()!=['List of devices attached']: raise Fail('private server not empty; refusing to attach')
        got=[]; used=set()
        for role in roles:
            ep=console_port(used); used.add(ep); name='d5'+role+secrets.token_hex(5); avd=Path(env['ANDROID_AVD_HOME']); data=avd/(name+'.avd'); data.mkdir(); (avd/(name+'.ini')).write_text(f'avd.ini.encoding=UTF-8\npath={data}\ntarget={image.split("/")[0]}\n',encoding='utf-8')
            (data/'config.ini').write_text('\n'.join([f'AvdId={name}',f'avd.ini.displayname={name}','abi.type=x86_64','hw.cpu.arch=x86_64',f'image.sysdir.1=system-images/{image}/','tag.id='+image.split('/')[1],'hw.cpu.ncore=2','hw.ramSize=2048','hw.lcd.width=800','hw.lcd.height=1600','hw.lcd.density=280','hw.keyboard=yes','hw.gpu.enabled=yes','disk.dataPartition.size=2G','hw.audioInput=no','hw.audioOutput=no','hw.sdCard=no','']) ,encoding='utf-8')
            with bound() as receipt:
                receipt.listen(1); receipt.settimeout(.6); rp=receipt.getsockname()[1]
                emu=stack.enter_context(child([emulator,'-avd',name,'-port',ep,'-report-console',f'tcp:{rp},max=15','-datadir',data,'-no-window','-no-snapshot','-no-metrics','-no-audio','-no-boot-anim','-camera-back','none','-camera-front','none','-gpu','swiftshader_indirect'],env,root,role))
                end=time.monotonic()+95
                while time.monotonic()<end:
                    if emu.poll() is not None: raise Fail(role+': disposable emulator exited before reporting its port ('+str(emu.returncode)+')')
                    try: conn,_=receipt.accept()
                    except TimeoutError: continue
                    with conn:
                        conn.settimeout(3)
                        if conn.recv(64).strip()!=str(ep).encode(): raise Fail('console provenance mismatch')
                    break
                else: raise Fail(role+': no launch receipt')
            end=time.monotonic()+150
            while time.monotonic()<end:
                if emu.poll() is not None: raise Fail(role+': disposable emulator exited during boot')
                ls=listing()
                inventory(ls, used)
                try: tid=select_transport(ls,ep)
                except Fail: sleeper(); continue
                d=Device(base,env,root,server,emu,tid)
                if not booted(d,name): sleeper(); continue
                got.append(d); print(role+': verified fresh boot and owned transport',flush=True); break
            else: raise Fail(role+': no booted transport on private server')
        yield got
