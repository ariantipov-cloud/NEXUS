package com.nexus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerUrlValidatorTest {
    @Test fun acceptsHttpsOriginAndNormalizesTrailingSlash() {
        assertEquals("https://nexus.example.com", ServerUrlValidator.normalize(" https://NEXUS.example.com/ "))
    }

    @Test fun rejectsInsecureAndCredentialBearingUrls() {
        assertNull(ServerUrlValidator.normalize("http://nexus.example.com"))
        assertNull(ServerUrlValidator.normalize("https://user:password@nexus.example.com"))
    }

    @Test fun rejectsPathsQueriesAndFragments() {
        assertNull(ServerUrlValidator.normalize("https://nexus.example.com/api"))
        assertNull(ServerUrlValidator.normalize("https://nexus.example.com/?token=secret"))
        assertNull(ServerUrlValidator.normalize("https://nexus.example.com/#home"))
    }
}
