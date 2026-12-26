import os
import json
from datetime import datetime, timezone
from flask import Flask, request, jsonify
from flask_cors import CORS
from pymongo import MongoClient
import redis
import requests
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
CORS(app)

PORT = int(os.getenv("RESOLUTION_PORT", 5001))
MONGO_URI = os.getenv("MONGO_URI", "mongodb://mongo:27017/resolution_db")
REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = int(os.getenv("REDIS_PORT", 6379))
COMPLAINT_SERVICE_URL = os.getenv("COMPLAINT_SERVICE_URL", "http://complaint-service:3001")
STREAM_KEY = "complaint-events"

mongo_client = MongoClient(MONGO_URI)
db = mongo_client.get_default_database()
resolutions_col = db["resolutions"]

redis_client = redis.Redis(host=REDIS_HOST, port=REDIS_PORT, decode_responses=True)

VALID_TRANSITIONS = {
    "diajukan": ["diproses"],
    "diproses": ["selesai"],
    "selesai": [],
}


def log(level, message, **meta):
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "service": "resolution-service",
        "level": level,
        "message": message,
        **meta,
    }
    print(json.dumps(entry), flush=True)


def validate_transition(current_status, next_status):
    if next_status not in ["diajukan", "diproses", "selesai"]:
        return False, f"Status '{next_status}' tidak valid."
    if current_status == next_status:
        return True, None
    allowed = VALID_TRANSITIONS.get(current_status, [])
    if next_status not in allowed:
        return (
            False,
            f"Perubahan status dari '{current_status}' ke '{next_status}' ditolak. Urutan wajib: diajukan -> diproses -> selesai.",
        )
    return True, None


@app.before_request
def before_req():
    request.request_id = request.headers.get("X-Request-Id", "no-request-id")
    log("info", f"Incoming {request.method} {request.path}", requestId=request.request_id)


@app.get("/health")
def health():
    try:
        mongo_client.admin.command("ping")
        return jsonify({"status": "ok", "service": "resolution-service"})
    except Exception as e:
        return jsonify({"status": "error", "service": "resolution-service", "error": str(e)}), 503


@app.get("/resolutions/<int:complaint_id>")
def get_resolutions(complaint_id):
    docs = list(
        resolutions_col.find({"complaint_id": complaint_id}, {"_id": 0}).sort("created_at", 1)
    )
    return jsonify({"complaint_id": complaint_id, "history": docs})


@app.post("/resolutions/<int:complaint_id>")
def add_resolution(complaint_id):
    body = request.get_json(silent=True) or {}
    note = (body.get("note") or "").strip()
    next_status = (body.get("status") or "").strip()
    officer_id = request.headers.get("X-User-Id", body.get("officer_id", "petugas-1"))
    officer_name = request.headers.get("X-User-Name", body.get("officer_name", "Petugas Kampus"))

    if not note or not next_status:
        return jsonify({"message": "Field note dan status wajib diisi."}), 400

    # 1. Komunikasi synchronous: cek status pengaduan saat ini ke complaint-service
    try:
        resp = requests.get(
            f"{COMPLAINT_SERVICE_URL}/complaints/{complaint_id}",
            headers={"X-Request-Id": request.request_id},
            timeout=5,
        )
        if resp.status_code == 404:
            return jsonify({"message": "Pengaduan tidak ditemukan."}), 404
        resp.raise_for_status()
        current_status = resp.json()["data"]["status"]
    except Exception as e:
        log("error", "Failed to fetch complaint from complaint-service", requestId=request.request_id, error=str(e))
        return jsonify({"message": "Gagal menghubungi Complaint Service.", "error": str(e)}), 502

    # 2. Validasi urutan status (diajukan -> diproses -> selesai)
    ok, err_msg = validate_transition(current_status, next_status)
    if not ok:
        log(
            "warn",
            "Invalid status transition rejected",
            requestId=request.request_id,
            complaintId=complaint_id,
            fromStatus=current_status,
            toStatus=next_status,
        )
        return jsonify({"message": err_msg}), 400

    # 3. Simpan riwayat tanggapan & perubahan status ke MongoDB
    now_iso = datetime.now(timezone.utc).isoformat()
    doc = {
        "complaint_id": complaint_id,
        "officer_id": officer_id,
        "officer_name": officer_name,
        "note": note,
        "previous_status": current_status,
        "status": next_status,
        "created_at": now_iso,
    }
    resolutions_col.insert_one(dict(doc))

    # 4. Publish event asynchronous ke Redis Streams
    event_name = "complaint.resolved" if next_status == "selesai" else "resolution.updated"
    try:
        redis_client.xadd(
            STREAM_KEY,
            {
                "event": event_name,
                "complaint_id": str(complaint_id),
                "status": next_status,
                "officer_name": officer_name,
                "note": note,
                "request_id": request.request_id,
                "timestamp": now_iso,
            },
        )
        log(
            "info",
            "Published async event to Redis Streams",
            event=event_name,
            complaintId=complaint_id,
            status=next_status,
            requestId=request.request_id,
        )
    except Exception as e:
        log("error", "Failed to publish event to Redis", requestId=request.request_id, error=str(e))

    return (
        jsonify(
            {
                "message": "Tanggapan berhasil disimpan dan event dikirim.",
                "event": event_name,
                "data": doc,
            }
        ),
        201,
    )


if __name__ == "__main__":
    log("info", f"resolution-service running on port {PORT}")
    app.run(host="0.0.0.0", port=PORT)