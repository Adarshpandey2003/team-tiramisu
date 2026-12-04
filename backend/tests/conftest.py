"""Shared pytest setup. Runs before any test module imports app.settings."""
import os

# Never download / load the real Whisper model from the app lifespan during tests (tests patch in a fake model).
os.environ["WHISPER_PRELOAD"] = "false"
