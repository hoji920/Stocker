"""서버 진입점: `uvicorn backend.main:app` (run.ps1, render.yaml, deploy/oracle_setup.sh).

앱 조립은 backend/app.py (create_app), 의존성 조립은 backend/container.py (build_container)."""
from backend.app import create_app

app = create_app()
