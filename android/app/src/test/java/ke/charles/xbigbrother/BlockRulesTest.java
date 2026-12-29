package ke.charles.xbigbrother;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.Test;

public class BlockRulesTest {
    private static Map<String, List<String>> rules() {
        Map<String, List<String>> rules = new HashMap<>();
        rules.put("a.wifi", Collections.singletonList("wifi"));
        rules.put("a.mobile", Collections.singletonList("mobile"));
        rules.put("a.roaming", Collections.singletonList("roaming"));
        return rules;
    }

    private static Set<String> set(String... names) {
        return new HashSet<>(Arrays.asList(names));
    }

    @Test
    public void rulesApplyOnlyToTheirNetwork() {
        assertEquals(set("a.wifi"), BlockRules.blocked(rules(), true, false, false));
        assertEquals(set("a.mobile"), BlockRules.blocked(rules(), false, true, false));
        assertEquals(set("a.mobile", "a.roaming"), BlockRules.blocked(rules(), false, true, true));
    }

    @Test
    public void nothingIsBlockedWithoutAKnownNetworkOrRules() {
        assertTrue(BlockRules.blocked(rules(), false, false, true).isEmpty());
        assertTrue(BlockRules.blocked(Collections.<String, List<String>>emptyMap(), true, true, true).isEmpty());
    }

    @Test
    public void onlyRealPackageNamesAreAccepted() {
        assertTrue(BlockRules.validPackage("com.example.App_2"));
        for (String name : new String[] {null, "", "android", "com..x", "com.example/x", "../x.y", "com.1x"}) {
            assertFalse(String.valueOf(name), BlockRules.validPackage(name));
        }
    }
}
