package app.prisme;

import static org.junit.Assert.assertEquals;

import java.util.List;
import org.junit.Test;

public class ListsTest {
    @Test
    public void plusieursArticlesEnUneFois() {
        assertEquals(List.of("lait", "œufs", "2,5 kg de farine"), Lists.split(" lait, œufs ,2,5 kg de farine,, "));
        assertEquals(List.of("pain", "beurre"), Lists.split("pain\nbeurre;"));
        assertEquals(List.of(), Lists.split(" , "));
    }
}
