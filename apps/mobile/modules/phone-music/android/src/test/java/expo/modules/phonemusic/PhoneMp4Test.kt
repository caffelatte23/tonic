package expo.modules.phonemusic

import org.junit.Assert.*
import org.junit.Test

class PhoneMp4Test {
  @Test fun pickerStartsAtCommonDirectory() {
    assertEquals("Music/A", commonFolder(listOf("Music/A/", "Music/A/B/")))
    assertEquals("Music", commonFolder(listOf("Music/A/", "Music/AB/")))
    assertEquals("", commonFolder(listOf("Music/", "Music2/")))
    assertEquals("primary:Music", folderId("external_primary", "Music/"))
    assertEquals("ABCD-1234:", folderId("abcd-1234", ""))
  }

  @Test fun accessStopsAtDirectoryAndVolumeBoundaries() {
    assertTrue(inside("primary:Music", "primary:Music"))
    assertTrue(inside("primary:Music/A", "primary:Music"))
    assertTrue(inside("primary:Music", "primary:"))
    assertFalse(inside("primary:Music2", "primary:Music"))
    assertFalse(inside("ABCD-1234:Music", "primary:Music"))
  }
}
