"""Two real app sandboxes. Use only accessibility state / Android input, never app internals."""
import re
import secrets
import time
from xml.etree import ElementTree as ET

APP = 'com.digital5.messenger'
BASE = 'http://127.0.0.1:18880/api/v1'
HINT = 'Ask this contact to allow delivery'

class Fail(Exception): pass

def nodes(root):
    return (n for n in root.iter('node') if n.get('package') == APP and n.get('bounds') not in (None, '[0,0][0,0]'))

def one(root, pred):
    hits = [n for n in nodes(root) if pred(n)]
    if len(hits) > 1: raise Fail('ambiguous UI selector')
    return hits[0] if hits else None

def label(s):
    return lambda n: s in (n.get('text'), n.get('content-desc'), n.get('hint'))

def action(root, text):
    # Android may expose both a button description and the text inside it.
    # Each exact label must resolve to the same in-app clickable ancestor.
    parents = {child: parent for parent in root.iter() for child in parent}
    targets = set()
    for node in nodes(root):
        if not label(text)(node): continue
        while node.get('clickable') != 'true':
            node = parents.get(node)
            if node is None or node.get('package') != APP: break
        if node is not None and node.get('package') == APP and node.get('clickable') == 'true':
            targets.add(node)
    if len(targets) > 1: raise Fail('ambiguous UI action')
    return next(iter(targets), None)


def bubble(body, status):
    suffix = {'received':'', 'sent':', Sent to server', 'failed':', failed'}[status]
    return re.compile(re.escape(body) + r', [0-2]\d:[0-5]\d' + re.escape(suffix)).fullmatch

def message_node(root, body, status=None):
    # Count the unique journey body before filtering by status. A sent copy
    # alongside the original denied bubble is not a successful retry.
    prefix = re.compile(re.escape(body) + r', [0-2]\d:[0-5]\d(?:, |$)')
    n = one(root, lambda n: prefix.match(n.get('content-desc', '')))
    if n is not None and (status is None or bubble(body, status)(n.get('content-desc', ''))):
        return n

def denial(desc, body):
    return bool(re.fullmatch(re.escape(body) + r', [0-2]\d:[0-5]\d, (?:failed|not sent)[.,\s]+' + re.escape(HINT) + r'.*', desc, re.I | re.S))

def denied_node(root, body):
    # RN Android may append accessibilityHint to content-desc or expose a child Text.
    n = message_node(root, body)
    if n is None: return None
    d = n.get('content-desc', '')
    if denial(d, body): return n
    if re.fullmatch(re.escape(body)+r', [0-2]\d:[0-5]\d, (?:failed|not sent)', d, re.I) and any(
            HINT in v for item in n.iter() for v in item.attrib.values()): return n

class UI:
    def __init__(self, device, role): self.dev, self.role = device, role

    def tree(self):
        # UIAutomator can append a status line after the XML on the PTY.
        xml, end, tail = self.dev.hierarchy().partition('</hierarchy>')
        if not end or tail.strip() not in ('', 'UI hierarchy dumped to: /dev/tty', 'UI hierchary dumped to: /dev/tty'):
            raise Fail(self.role+': invalid hierarchy')
        try: return ET.fromstring(xml + end)
        except ET.ParseError: raise Fail(self.role+': invalid hierarchy') from None

    def swipe(self, rect):
        x1,y1,x2,y2=rect; x=(x1+x2)//2; h=y2-y1
        self.dev.shell('input','swipe',str(x),str(y1+3*h//4),str(x),str(y1+h//4),'350')

    def until(self, lookup, what, scroll=False, timeout=55):
        end=time.monotonic()+timeout; last=0
        while time.monotonic()<end:
            root=self.tree(); n=lookup(root)
            if n is not None: return n
            if scroll and time.monotonic()-last>3:
                area=next((x for x in nodes(root) if x.get('scrollable')=='true'),None)
                if area is not None: self.swipe(rect(area)); last=time.monotonic()
            time.sleep(.35)
        raise Fail(f'{self.role}: timeout: {what}')

    def see(self,s,scroll=False):
        return self.until(lambda root:one(root,label(s)),s,scroll)

    def tap(self,n):
        if n.get('enabled')=='false': raise Fail(self.role+': control disabled')
        x1,y1,x2,y2=rect(n)
        self.dev.shell('input','tap',str((x1+x2)//2),str((y1+y2)//2))

    def click(self,s,scroll=False): self.tap(self.until(lambda root:action(root,s),s,scroll))

    def fill(self,placeholder,value):
        if not re.fullmatch(r'[a-zA-Z0-9 ]+',value): raise Fail('unsafe input')
        def edit(root): return one(root,lambda n:n.get('class')=='android.widget.EditText' and label(placeholder)(n))
        self.tap(self.until(edit,'empty '+placeholder))
        self.dev.shell('input','text',value.replace(' ','%s'))
        self.until(lambda root:one(root,lambda n:n.get('class')=='android.widget.EditText' and n.get('text')==value),'typed value readback')
        # Never send Back blindly: with a hardware keyboard that would navigate away.
        if re.search(r'\bmInputShown=true\b',self.dev.shell('dumpsys','input_method')):
            self.dev.shell('input','keyevent','4')

    def signup(self,name,private_entry):
        self.see('Sign Up'); self.click('Settings')
        # On a clean install the URL is bundled, not a persisted personal setting.
        self.until(lambda root:one(root,lambda n:n.get('class')=='android.widget.EditText' and n.get('text')==BASE),'local API URL',True)
        self.see('Online',True); self.click('Back'); self.fill('Username',name)
        private_entry(self.role)
        self.click('Create account'); self.see('New chat')

    def open_chat(self,name):
        self.click('New chat'); self.fill('Username',name); self.click('Start chat'); self.see('View profile for '+name)

    def send(self,body): self.fill('Type a message...',body); self.click('Send message')

    def message(self,body,status):
        return self.until(lambda r:message_node(r,body,status),status+' message bubble')


def rect(n):
    x1,y1,x2,y2=map(int,re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]',n.get('bounds','')).groups())
    if x2<=x1 or y2<=y1: raise Fail('empty UI bounds')
    return x1,y1,x2,y2

def watch_denied(a, b, peer, body, positive=None, seconds=9):
    # Foreground polling runs every three seconds. Sample both chats through
    # multiple opportunities, then tap only the last observed denied row.
    samples, end = 0, None
    while True:
        started = time.monotonic()
        root = b.tree()
        known = one(root, label('No messages yet')) if positive is None else message_node(root, positive, 'received')
        if one(root, label('View profile for '+peer)) is None or known is None:
            raise Fail('Bob is not displaying the known live conversation')
        if any(body in v for n in nodes(root) for v in (n.get('content-desc',''), n.get('text',''))):
            raise Fail('forbidden body appeared on Bob')
        denied = denied_node(a.tree(), body)
        if denied is None: raise Fail('Alice lost the original permission denial')
        if end is None: end = time.monotonic() + seconds
        samples += 1
        if samples >= 3 and started >= end: return denied
        time.sleep(.4)

def journey(alice,bob,private_entry,mark):
    a,b=UI(alice,'Alice'),UI(bob,'Bob'); tag=secrets.token_hex(4); an,bn='alice'+tag,'bob'+tag
    before,good,reply,after,live=[s+' '+tag for s in ('Pending note','Hello Bob','Hello Alice','Revoked note','Still online')]
    b.signup(bn, private_entry); a.signup(an, private_entry); mark('two-registrations')
    b.click('Settings'); b.see('Inbox protection is off',True); b.click('Enable inbox protection',True); b.see('Inbox protection is on'); b.click('Back')
    # Pre-open by username to bind the contact name even before a first inbound envelope.
    b.open_chat(an); b.see('No messages yet')
    a.open_chat(bn); a.see('Unverified contact · comparison is optional'); a.click('View profile for '+bn)
    a.click('Request permission to send',True); a.see('Request submitted. This does not mean you can send yet.',True); a.click('Close',True)
    a.send(before); a.until(lambda r:denied_node(r,before),'permission-specific denial before consent')
    watch_denied(a,b,an,before); mark('request-does-not-authorize')
    b.click('Back to chats'); b.click('Settings'); b.click('Accept request from '+an,True); b.see('No pending requests',True); b.click('Back'); b.open_chat(an)
    b.see('No messages yet'); original = watch_denied(a,b,an,before); mark('explicit-approval')
    a.tap(original); a.message(before,'sent'); b.message(before,'received'); mark('explicit-retry-after-approval')
    a.send(good); a.message(good,'sent'); b.message(good,'received'); b.send(reply); b.message(reply,'sent'); a.message(reply,'received'); mark('two-way-delivery')
    b.click('View profile for '+an); b.see('Delivery allowed',True); b.click('Revoke delivery',True); b.see('Delivery not allowed',True); b.click('Close',True)
    # Reopen reads relay state, rather than relying on the optimistic local toggle.
    b.click('View profile for '+an); b.see('Delivery not allowed',True); b.click('Close',True)
    a.send(after); a.until(lambda r:denied_node(r,after),'permission-specific denial after revoke')
    watch_denied(a,b,an,after,good,15); mark('revoked-send-denied')
    b.send(live); a.message(live,'received'); b.message(live,'sent'); watch_denied(a,b,an,after,good,3)
    mark('recipient-absence-and-reverse-liveness')
