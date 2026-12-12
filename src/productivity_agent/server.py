import os
from pathlib import Path

from .api import create_app

database_path = os.getenv("DATABASE_PATH", "/tmp/daypilot.db")

enabled = bool(os.getenv("DAVE_DATABASE_URL") or os.getenv("DAVE_TEMPORARY_PREVIEW") == "1")
app = create_app(Path(database_path), with_dave=enabled)

if enabled:
    from assistant.dave.app import create_app as create_dave
    workspace = create_dave(mount_path="/dave")
    app.mount("/dave", workspace)
    # Mounted apps do not automatically receive lifespan events.
    app.router.lifespan_context = lambda _: workspace.router.lifespan_context(workspace)
