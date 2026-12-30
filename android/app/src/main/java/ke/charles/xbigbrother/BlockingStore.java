package ke.charles.xbigbrother;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** Blocking choices in private storage. Blocking is off unless the user turned it on. */
final class BlockingStore {
    static final String REVOKED = "revoked";
    static final String FAILED = "failed";

    private final SharedPreferences state;
    private final SharedPreferences rules;

    BlockingStore(Context context) {
        state = context.getSharedPreferences("blocking", Context.MODE_PRIVATE);
        rules = context.getSharedPreferences("blocking-rules", Context.MODE_PRIVATE);
    }

    boolean enabled() {
        return state.getBoolean("enabled", false);
    }

    /** Why blocking stopped without the user turning it off, or null. */
    String stopped() {
        return state.getString("stopped", null);
    }

    void setState(boolean enabled, String stopped) {
        state.edit().putBoolean("enabled", enabled).putString("stopped", stopped).apply();
    }

    Map<String, Set<String>> rules() {
        Map<String, Set<String>> result = new TreeMap<>();
        for (Map.Entry<String, ?> entry : rules.getAll().entrySet()) {
            if (entry.getValue() instanceof Set) {
                Set<String> kinds = new HashSet<>();
                for (Object kind : (Set<?>) entry.getValue()) {
                    kinds.add(String.valueOf(kind));
                }
                result.put(entry.getKey(), kinds);
            }
        }
        return result;
    }

    void setRules(Map<String, Set<String>> next) {
        SharedPreferences.Editor edit = rules.edit().clear();
        for (Map.Entry<String, Set<String>> entry : next.entrySet()) {
            edit.putStringSet(entry.getKey(), entry.getValue());
        }
        edit.apply();
    }

    void clear() {
        state.edit().clear().apply();
        rules.edit().clear().apply();
    }
}
