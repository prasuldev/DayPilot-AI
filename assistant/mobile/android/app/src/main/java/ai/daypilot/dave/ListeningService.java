package ai.daypilot.dave;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.android.RecognitionListener;
import org.vosk.android.SpeechService;
import org.vosk.android.StorageService;

/** Started by a visible activity only. No boot receiver, restart or lock-screen overlay. */
public final class ListeningService extends Service implements RecognitionListener {
    static final String START = "ai.daypilot.dave.START";
    private static final String STOP = "ai.daypilot.dave.STOP";
    private static final String CHANNEL = "hands-free";
    static String status = "Listening is off";
    static Runnable observer;
    static boolean running;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Runnable timeout = () -> finish("The voice session timed out. Tap Start to try again.");
    private final Runnable expiry = () -> finish("Session finished. Tap Start to listen again.");
    private NotificationManager notifications;
    private PowerManager.WakeLock cpu;
    private Model model;
    private Recognizer recognizer;
    private SpeechService microphone;
    private TextToSpeech speaker;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private VoiceCore core;
    private boolean active, busy, lookup;
    private int sequence;
    private String replyKind;

    @Override public IBinder onBind(Intent intent) { return null; }

    private Notification notification(String state) {
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this, 1,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        PendingIntent stop = PendingIntent.getService(this, 2, new Intent(this, ListeningService.class).setAction(STOP), flags);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.voice).setContentTitle("Dave • Hands-free")
                .setContentText(state).setOngoing(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(open)
                .addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, R.drawable.voice),
                        "Stop", stop).build());
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            PendingIntent workspace = PendingIntent.getActivity(this, 3,
                    new Intent(this, WorkspaceActivity.class), flags);
            builder.addAction(new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, R.drawable.voice),
                    "Workspace", workspace).setAuthenticationRequired(true).build());
        }
        return builder.build();
    }

    private void update(String text) {
        status = text;
        if (active) notifications.notify(41, notification(text));
        if (observer != null) observer.run();
    }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        if (intent == null || !START.equals(intent.getAction())) {
            finish("Listening is off");
            return START_NOT_STICKY;
        }
        if (active) return START_NOT_STICKY;
        notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel(CHANNEL, "Hands-free listening",
                NotificationManager.IMPORTANCE_LOW));
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ||
                !notifications.areNotificationsEnabled() ||
                notifications.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) {
            finish("Allow the microphone and hands-free notifications first.");
            return START_NOT_STICKY;
        }
        try {
            startForeground(41, notification("Preparing speech…"), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            active = running = true;
            lookup = getSharedPreferences("voice", 0).getBoolean("lookup", false);
            cpu = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ai.daypilot.dave:Listening");
            long duration = getSharedPreferences("voice", 0).getInt("hours", 1) * 3600000L;
            cpu.acquire(duration + 10000);
            main.postDelayed(expiry, duration);
            main.postDelayed(timeout, 60000);
            update("Preparing offline speech…");
            audio = getSystemService(AudioManager.class);
            speaker = new TextToSpeech(this, code -> main.post(() -> startSpeaker(code)));
        } catch (RuntimeException denied) {
            finish("Couldn’t start. Check microphone access and try again.");
        }
        return START_NOT_STICKY;
    }

    private void startSpeaker(int code) {
        if (!active) return;
        try {
            if (code != TextToSpeech.SUCCESS) throw new IllegalStateException();
            Voice selected = null;
            for (Voice v : speaker.getVoices()) {
                if (!v.getLocale().getLanguage().equals(Locale.ENGLISH.getLanguage()) || v.isNetworkConnectionRequired() ||
                        v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                if (selected == null || v.getQuality() > selected.getQuality()) selected = v;
            }
            if (selected == null || speaker.setVoice(selected) != TextToSpeech.SUCCESS) throw new IllegalStateException();
            speaker.setSpeechRate(.94f);
            AudioAttributes attrs = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
            speaker.setAudioAttributes(attrs);
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(change -> {
                        if (active && busy && change < 0) finish("Audio interrupted. Tap Start to resume.");
                    }, main).build();
            speaker.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) { main.postDelayed(() -> resume(id), 300); }
                @Override public void onError(String id) {
                    main.post(() -> { if (active && id.equals(String.valueOf(sequence))) finish("Speech output failed."); });
                }
            });
            // Vosk copies only the bundled model to its own app-specific directory.
            StorageService.unpack(this, "en-us", "voice-model", this::startRecognition,
                    error -> { if (active) finish("The offline speech model is missing or incomplete."); });
        } catch (RuntimeException error) {
            finish("Install an offline English speech voice in Android settings.");
        }
    }

    private void startRecognition(Model loaded) {
        if (!active) { loaded.close(); return; }
        model = loaded;
        try {
            core = new VoiceCore(this);
            recognizer = new Recognizer(model, 16000f);
            recognizer.setWords(true);
            microphone = new SpeechService(recognizer, 16000f);
            if (!microphone.startListening(this)) throw new IllegalStateException();
            main.removeCallbacks(timeout);
            update("Listening for “Hey Dave”");
        } catch (Exception error) {
            finish("Speech could not start. Check the microphone and English model.");
        }
    }

    @Override public void onPartialResult(String partial) {} // Never trigger on partial words.
    @Override public void onResult(String hypothesis) {
        if (!active || busy) return;
        try {
            if (audio.getMode() == AudioManager.MODE_IN_CALL || audio.getMode() == AudioManager.MODE_IN_COMMUNICATION) return;
            JSONObject action = core.hear(hypothesis, lookup);
            String kind = action.getString("kind");
            if ("ignore".equals(kind)) return;
            if ("stop".equals(kind)) { finish("Listening is off"); return; }
            busy = true;
            microphone.setPause(true);
            int request = ++sequence;
            main.postDelayed(timeout, 25000);
            if (lookup && "lookup".equals(kind)) {
                update("Looking up a public topic…");
                String topic = action.getString("topic");
                io.execute(() -> {
                    try {
                        String body = VoiceCore.fetchArticle(topic);
                        main.post(() -> article(request, body));
                    } catch (Exception failed) { main.post(() -> article(request, null)); }
                });
            } else speak(kind, action.getString("text"));
        } catch (Exception error) {
            finish("Couldn’t process speech. Tap Start to retry.");
        }
    }

    private void article(int request, String body) {
        if (!active || request != sequence) return;
        String answer = "Wikipedia is unavailable. Try again later.";
        try {
            if (body != null) answer = core.invoke(new JSONObject().put("op", "article").put("body", body)).getString("text");
        } catch (Exception ignored) { /* Keep the explicit unavailable reply. */ }
        speak("answer", answer);
    }

    private void speak(String kind, String text) {
        if (!active) return;
        main.removeCallbacks(timeout);
        main.postDelayed(timeout, 55000);
        replyKind = kind;
        update("Speaking • microphone processing paused");
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED ||
                speaker.speak(text, TextToSpeech.QUEUE_FLUSH, null, String.valueOf(sequence)) != TextToSpeech.SUCCESS)
            finish("Audio unavailable. Tap Start to try again.");
    }

    private void resume(String id) {
        if (!active || !busy || !String.valueOf(sequence).equals(id)) return;
        try {
            main.removeCallbacks(timeout);
            audio.abandonAudioFocusRequest(focus);
            core.invoke(new JSONObject().put("op", "resume").put("kind", replyKind));
            microphone.reset();
            microphone.setPause(false);
            busy = false;
            update("Listening for “Hey Dave”");
        } catch (Exception error) { finish("Couldn’t resume listening."); }
    }

    @Override public void onFinalResult(String last) { if (active) finish("Listening ended."); }
    @Override public void onError(Exception error) { if (active) finish("Microphone unavailable."); }
    @Override public void onTimeout() { if (active) finish("Listening ended."); }

    private void finish(String message) {
        active = running = false;
        sequence++;
        update(message);
        stopSelf();
    }

    @Override public void onDestroy() {
        if (active) { active = running = false; update("Listening is off"); }
        main.removeCallbacksAndMessages(null);
        io.shutdownNow();
        if (microphone != null) { microphone.cancel(); microphone.shutdown(); }
        if (recognizer != null) recognizer.close();
        if (model != null) model.close();
        if (speaker != null) { speaker.stop(); speaker.shutdown(); }
        if (focus != null) audio.abandonAudioFocusRequest(focus);
        if (cpu != null && cpu.isHeld()) cpu.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
