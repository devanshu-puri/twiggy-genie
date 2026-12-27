"""Let the suite run on a fresh clone with no `.env`."""

import os

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///./pytest_placeholder.db")
