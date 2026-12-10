package com.lobnanprint.barcodescanner;

import org.junit.Test;
import static org.junit.Assert.*;

public class ScannerVersionTest {
    @Test public void officialScannerTagsOnly(){
        assertEquals("1.0.3",ScannerVersion.fromTag("scanner-android-v1.0.3"));
        assertNull(ScannerVersion.fromTag("scanner-android-test-v1.0.3"));
        assertNull(ScannerVersion.fromTag("desktop-v1.1.603"));
        assertNull(ScannerVersion.fromTag("scanner-android-v1.0.3-malware"));
        assertNull(ScannerVersion.fromTag("https://attacker.invalid"));
    }

    @Test public void updateMustBeStrictlyNewer(){
        assertTrue(ScannerVersion.isNewer("1.0.3","1.0.2"));
        assertTrue(ScannerVersion.isNewer("1.1.0","1.0.99"));
        assertFalse(ScannerVersion.isNewer("1.0.2","1.0.2"));
        assertFalse(ScannerVersion.isNewer("1.0.1","1.0.2"));
        assertFalse(ScannerVersion.isNewer("1.0.3","1.0.2-test"));
        assertFalse(ScannerVersion.isNewer("bad","1.0.2"));
    }
}
