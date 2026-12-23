package ai.daypilot.dave;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.IOException;
import java.io.InputStream;

public final class MainActivity extends Activity {
    private LinearLayout column;
    private TextView status;
    private Button toggle;
    private CheckBox lookup, longSession;
    private boolean installed;
    private final int accent = Color.rgb(136, 237, 216);
    private final int muted = Color.rgb(185, 196, 215);

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView label(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextColor(color);
        t.setTextSize(size);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(dp(3), 1f);
        t.setPadding(0, dp(8), 0, dp(8));
        column.addView(t);
        return t;
    }

    private Button button(String title, boolean primary, View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(title);
        b.setAllCaps(false);
        b.setTextSize(17);
        b.setMinimumHeight(dp(56));
        b.setTextColor(primary ? Color.rgb(13, 30, 38) : Color.WHITE);
        GradientDrawable fill = new GradientDrawable();
        fill.setCornerRadius(dp(18));
        fill.setColor(primary ? accent : Color.rgb(38, 46, 66));
        b.setBackground(fill);
        b.setOnClickListener(listener);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.setMargins(0, dp(10), 0, dp(8));
        column.addView(b, params);
        return b;
    }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.rgb(13, 18, 32));
        if (Build.VERSION.SDK_INT >= 30) {
            scroll.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(24), dp(32), dp(24), dp(34));
        scroll.addView(column);
        setContentView(scroll);
        label("D A V E   /   V O I C E", 13, accent, true);
        label("Hey Dave", 40, Color.WHITE, true);
        label("Start while unlocked, then lock your phone. Speak in English. Anyone nearby can ask a public question.", 17, muted, false);
        status = label("", 16, accent, true);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        lookup = new CheckBox(this);
        lookup.setText("Allow public Wikipedia lookups");
        lookup.setTextSize(16);
        lookup.setTextColor(Color.WHITE);
        lookup.setChecked(getSharedPreferences("voice", 0).getBoolean("lookup", false));
        lookup.setOnCheckedChangeListener((v, checked) ->
                getSharedPreferences("voice", 0).edit().putBoolean("lookup", checked).apply());
        column.addView(lookup);
        label("Only “look up” sends a topic to English Wikipedia. Leave out private details. Audio stays on the phone.", 14, muted, false);
        longSession = new CheckBox(this);
        longSession.setText("Listen for 8 hours instead of 1");
        longSession.setTextColor(Color.WHITE);
        longSession.setTextSize(16);
        longSession.setChecked(getSharedPreferences("voice", 0).getInt("hours", 1) == 8);
        longSession.setOnCheckedChangeListener((v, checked) ->
                getSharedPreferences("voice", 0).edit().putInt("hours", checked ? 8 : 1).apply());
        column.addView(longSession);
        toggle = button("Start listening", true, v -> {
            if (ListeningService.running) stopService(new Intent(this, ListeningService.class));
            else requestStart();
        });
        label("Listening uses battery. Say “Hey Dave, stop listening” or tap Stop in the notification.", 14, muted, false);
        label("Try saying", 19, Color.WHITE, true);
        label("“Hey Dave, what time is it?”\n“Hey Dave, twelve times five.”\n“Hey Dave, look up Saturn.”", 16, muted, false);
        button("Open my Dave workspace", false, v -> startActivity(new Intent(this, WorkspaceActivity.class)));
        label("For private requests, unlock and use your signed-in workspace. Lookups quote Wikipedia contributors under CC BY-SA 4.0.", 13, muted, false);
        try (InputStream ignored = getAssets().open("en-us/am/final.mdl")) {
            installed = true;
        } catch (IOException ignored) { installed = false; }
    }

    @Override protected void onResume() {
        super.onResume();
        ListeningService.observer = this::refresh;
        refresh();
    }

    @Override protected void onPause() {
        ListeningService.observer = null;
        super.onPause();
    }

    private void refresh() {
        status.setText(installed ? ListeningService.status : "Speech model missing from this build.");
        toggle.setEnabled(installed);
        toggle.setAlpha(installed ? 1f : .5f);
        toggle.setText(ListeningService.running ? "Stop listening" : "Start listening");
        lookup.setEnabled(!ListeningService.running);
        longSession.setEnabled(!ListeningService.running);
    }

    private void requestStart() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ||
                (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)) {
            requestPermissions(Build.VERSION.SDK_INT >= 33
                ? new String[]{Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS}
                : new String[]{Manifest.permission.RECORD_AUDIO}, 1);
            return;
        }
        launch();
    }

    @Override public void onRequestPermissionsResult(int id, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(id, permissions, grants);
        if (id != 1 || grants.length == 0) return;
        for (int grant : grants) {
            if (grant != PackageManager.PERMISSION_GRANTED) {
                status.setText("Allow microphone and notifications to start a visible session.");
                return;
            }
        }
        launch();
    }

    private void launch() {
        if (!installed || isFinishing() || isDestroyed() || getSystemService(KeyguardManager.class).isDeviceLocked()) return;
        if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            status.setText("Enable notifications to see and stop the session.");
            return;
        }
        try {
            startForegroundService(new Intent(this, ListeningService.class).setAction(ListeningService.START));
        } catch (RuntimeException denied) {
            status.setText("Couldn’t start. Keep Dave open and check microphone access.");
        }
    }
}
