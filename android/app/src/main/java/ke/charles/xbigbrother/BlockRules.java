package ke.charles.xbigbrother;

import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;

/** Decides which packages are blocked on the current network. */
final class BlockRules {
    static final String WIFI = "wifi";
    static final String MOBILE = "mobile";
    static final String ROAMING = "roaming";
    static final List<String> KINDS = Collections.unmodifiableList(Arrays.asList(WIFI, MOBILE, ROAMING));
    private static final Pattern PACKAGE_NAME = Pattern.compile("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+");

    private BlockRules() {}

    static boolean validPackage(String name) {
        return name != null && name.length() <= 255 && PACKAGE_NAME.matcher(name).matches();
    }

    /** Mobile rules also apply while roaming. No rule applies when the network type is unknown. */
    static Set<String> blocked(
        Map<String, ? extends Collection<String>> rules, boolean wifi, boolean mobile, boolean roaming
    ) {
        Set<String> result = new TreeSet<>();
        for (Map.Entry<String, ? extends Collection<String>> rule : rules.entrySet()) {
            Collection<String> kinds = rule.getValue();
            if ((wifi && kinds.contains(WIFI))
                || (mobile && (kinds.contains(MOBILE) || (roaming && kinds.contains(ROAMING))))) {
                result.add(rule.getKey());
            }
        }
        return result;
    }
}
