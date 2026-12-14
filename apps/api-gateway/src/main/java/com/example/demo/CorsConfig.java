package com.example.demo;

import java.util.Arrays;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Only the platform's own site may call the API from a browser.
 *
 * Credentials (the access_token cookie) are allowed, so the allowed origins
 * must be exact: a wildcard would let any website send requests carrying the
 * user's session. The origins come from NGINX_URL (comma-separated for more
 * than one), the platform's public HTTPS URL, e.g. https://localhost:4430.
 */
@Configuration
public class CorsConfig implements WebMvcConfigurer {

    private final String[] allowedOrigins;

    public CorsConfig(@Value("${NGINX_URL:https://localhost:4430}") String nginxUrl) {
        this.allowedOrigins = Arrays.stream(nginxUrl.split(","))
                .map(String::strip)
                .map(origin -> origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin)
                .filter(origin -> !origin.isEmpty())
                .toArray(String[]::new);

        if (allowedOrigins.length == 0) {
            throw new IllegalStateException("NGINX_URL must be set to the platform's public URL");
        }
        for (String origin : allowedOrigins) {
            if (origin.contains("*")) {
                throw new IllegalStateException(
                        "NGINX_URL must list exact origins, '*' is not allowed: " + origin);
            }
        }
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/**")
                .allowedOrigins(allowedOrigins)
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*")
                .allowCredentials(true);
    }
}
