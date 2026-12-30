FROM python:3.12.8-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /usr/sbin/nologin appuser

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=appuser:appuser backend ./backend
COPY --chown=appuser:appuser frontend ./frontend

RUN mkdir -p /tmp/clipvault_jobs && chown appuser:appuser /tmp/clipvault_jobs && chmod 0700 /tmp/clipvault_jobs

USER appuser

ENV PORT=8080 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    CLIPVAULT_CORS_ORIGINS=https://naeem313y.github.io
EXPOSE 8080

CMD ["python3", "-m", "backend.main"]
