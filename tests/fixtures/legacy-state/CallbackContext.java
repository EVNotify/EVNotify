import java.util.List;
import org.json.JSONObject;

class CallbackContext {
    int successes, errors;
    String error;
    JSONObject state;
    List<String> events;

    void success() {
        successes++;
        if (events != null) events.add("success");
    }

    void success(JSONObject result) {
        state = result;
        success();
    }

    void error(String value) {
        errors++;
        error = value;
    }
}
