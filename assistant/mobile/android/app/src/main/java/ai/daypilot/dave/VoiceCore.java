package ai.daypilot.dave;

import android.os.SystemClock;
import org.json.JSONObject;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.Function;
import org.mozilla.javascript.Scriptable;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.DateFormat;
import java.util.Date;
import java.util.Locale;
import javax.net.ssl.HttpsURLConnection;

/** Only the packaged decision code executes. Payloads cross the boundary as data. */
final class VoiceCore {
    private final Scriptable scope;
    private final Function call;

    VoiceCore(android.content.Context app) throws Exception {
        Context cx = Context.enter();
        try (InputStreamReader source = new InputStreamReader(app.getAssets().open("dave.js"), StandardCharsets.UTF_8)) {
            cx.setOptimizationLevel(-1);
            scope = cx.initSafeStandardObjects();
            cx.evaluateReader(scope, source, "dave.js", 1, null);
            Scriptable voice = (Scriptable) scope.get("DaveVoice", scope);
            call = (Function) voice.get("call", voice);
        } finally {
            Context.exit();
        }
    }

    JSONObject invoke(JSONObject request) throws Exception {
        Context cx = Context.enter();
        try {
            cx.setOptimizationLevel(-1);
            request.put("now", SystemClock.elapsedRealtime());
            Object response = call.call(cx, scope, scope, new Object[]{request.toString()});
            return new JSONObject(Context.toString(response));
        } finally {
            Context.exit();
        }
    }

    JSONObject hear(String hypothesis, boolean lookup) throws Exception {
        Date now = new Date();
        return invoke(new JSONObject().put("op", "hear").put("payload", new JSONObject(hypothesis))
                .put("clock", DateFormat.getTimeInstance(DateFormat.SHORT, Locale.US).format(now))
                .put("date", DateFormat.getDateInstance(DateFormat.FULL, Locale.US).format(now))
                .put("lookup", lookup));
    }

    static String fetchArticle(String topic) throws IOException {
        if (!topic.matches("[a-z][a-z '\\-]{1,67}")) throw new IOException();
        String query = URLEncoder.encode(topic, "UTF-8");
        URL url = new URL("https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2" +
                "&generator=search&gsrlimit=1&prop=extracts&exintro=1&explaintext=1&exchars=420&gsrsearch=" + query);
        HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
        try {
            c.setRequestProperty("User-Agent", "DaveVoice/0.1 (https://github.com/prasuldev/DayPilot-AI)");
            c.setConnectTimeout(5000);
            c.setReadTimeout(6500);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) throw new IOException();
            try (InputStream stream = c.getInputStream(); ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
                byte[] chunk = new byte[2048];
                int n;
                while ((n = stream.read(chunk)) != -1) {
                    if (Thread.currentThread().isInterrupted() || buffer.size() + n > 32768) throw new IOException();
                    buffer.write(chunk, 0, n);
                }
                return buffer.toString("UTF-8");
            }
        } finally {
            c.disconnect();
        }
    }
}
