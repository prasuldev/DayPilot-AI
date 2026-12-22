import os
from pathlib import Path

from .api import create_app

database_path = os.getenv("DATABASE_PATH", "/tmp/daypilot.db")

enabled = bool(os.getenv("DAVE_DATABASE_URL") or os.getenv("DAVE_TEMPORARY_PREVIEW") == "1")
app = create_app(Path(database_path), with_dave=enabled)

if enabled:
    # This deployment opts into metered chat and voice when the operator adds
    # the project key in Render. Never activate billing for other deployments.
    if (os.getenv("RENDER_EXTERNAL_HOSTNAME") == "daypilot-ai-28fd.onrender.com"
            and os.getenv("OPENAI_API_KEY", "").strip()):
        os.environ.setdefault("DAVE_OPENAI_MODEL", "gpt-5.4-mini")
        os.environ.setdefault("DAVE_REALTIME_MODEL", "gpt-realtime-2.1-mini")

    from assistant.dave.app import create_app as create_dave
    workspace = create_dave(mount_path="/dave")
    app.mount("/dave", workspace)
    # Mounted apps do not automatically receive lifespan events.
    app.router.lifespan_context = lambda _: workspace.router.lifespan_context(workspace)
