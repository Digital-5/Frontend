package com.digital5;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.flyway.autoconfigure.FlywayConfigurationCustomizer;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import static org.junit.jupiter.api.Assertions.assertTrue;

// Launch fixture only; never a native acceptance verdict. Uses production beans and migrations.
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT, properties={
    "server.address=127.0.0.1", "D5_FIREBASE_PROJECT_ID=", "spring.datasource.driver-class-name=org.h2.Driver",
    "spring.datasource.url=jdbc:h2:mem:native;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1",
    "spring.datasource.username=sa", "spring.datasource.password="})
class NativeLeaseTest {
    @TestConfiguration(proxyBeanMethods=false)
    static class MigrationConfig {
        @Bean org.springframework.boot.web.servlet.FilterRegistrationBean<jakarta.servlet.Filter> leaseProof() throws Exception {
            String proof = Files.readString(Path.of("lease-proof"));
            var filter = new org.springframework.boot.web.servlet.FilterRegistrationBean<jakarta.servlet.Filter>();
            filter.addUrlPatterns("/actuator/health/readiness");
            filter.setFilter((req, res, chain) -> {
                ((jakarta.servlet.http.HttpServletResponse) res).setHeader("X-Test-Lease", proof);
                chain.doFilter(req, res);
            });
            return filter;
        }
        @Bean FlywayConfigurationCustomizer useStagingPool(DataSource ds) { return f -> f.dataSource(ds); }
    }
    @LocalServerPort int port;
    @Autowired BootstrapConsole setup;
    @Test void serveUntilReleased() throws Exception {
        assertTrue(setup.offer(false, BootstrapConsole.localTerminal(System.console(), System.getenv())),
                "Fresh relay and private local setup console required");
        Path ready=Path.of("bound-port"), stop=Path.of("released");
        Files.writeString(ready.resolveSibling("bound.tmp"), Integer.toString(port));
        Files.move(ready.resolveSibling("bound.tmp"),ready,java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        long end=System.nanoTime()+Duration.ofMinutes(25).toNanos();
        while (!Files.exists(stop) && System.nanoTime()<end) Thread.sleep(200);
        assertTrue(Files.exists(stop), "lease expired");
    }
}
