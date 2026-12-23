package ai.daypilot.dave;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

/** Never put a transcript, identity or session token in this handoff. */
public final class WorkspaceActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!getSystemService(KeyguardManager.class).isDeviceLocked()) {
            stopService(new Intent(this, ListeningService.class));
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://daypilot-ai-28fd.onrender.com/dave/#voice-call")));
            } catch (ActivityNotFoundException missingBrowser) {
                Toast.makeText(this, "A web browser is needed for the workspace.", Toast.LENGTH_LONG).show();
            }
        }
        finish();
    }
}
