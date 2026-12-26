package expo.modules.phonemusic

import org.junit.Assert.assertEquals
import org.junit.Test

class TagFilesTest {
  @Test fun mixtureAllowsZerosOnlyInGrowth() {
    val old = byteArrayOf(1, 2, 3)
    val new = byteArrayOf(4, 5, 6, 7, 8)
    fun matches(vararg data: Byte) = matchesChunk(data, data.size, old, old.size, new, new.size)
    assertEquals(true, matches(4, 5, 3, 0, 8))
    assertEquals(false, matches(4, 0, 3, 7, 8))
    assertEquals(false, matches(4, 5, 3, 9))
    assertEquals(false, matchesChunk(byteArrayOf(1, 2, 3, 0), 4, new, 5, old, 3))
  }

  @Test fun recovery() {
    fun state(size: Long, hash: String?, mixed: Boolean = false) =
      classify(size, 3, 5, hash, "a", "b") { mixed }
    assertEquals("old", state(3, "a"))
    assertEquals("new", state(5, "b"))
    assertEquals("missing", state(0, null))
    assertEquals("partial", state(4, "c", true))
    assertEquals("changed", state(4, "c"))
    assertEquals("changed", state(2, "c", true))
    assertEquals("changed", state(6, "c", true))
  }
}
