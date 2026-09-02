import asyncio
import json
import time
from app.main import health, session, readiness
from app.market_feed import engine, Snapshot, SpotSnapshot, TokenState

async def test_api_and_websocket():
    # 1. Test Health Endpoint
    resp_health = await health()
    print("HEALTH STATUS:", resp_health)
    assert resp_health["status"] == "ok"

    # 2. Test Session Endpoint
    resp_session = await session()
    print("SESSION STATUS:", resp_session)
    assert "session" in resp_session

    # 3. Test Readiness Endpoint
    resp_readiness = await readiness()
    print("READINESS STATUS:", resp_readiness["overallState"])
    assert "overallState" in resp_readiness

    # 4. Populate dummy feed states for marketSignal verification
    now = time.time()
    engine.current_spot = 24520.0
    engine.current_atm = 24500.0

    # Spot history (5 minutes)
    engine.spot_history.clear()
    for i in range(0, 360, 30):
        engine._add_spot_history(now - (360 - i), 24500.0 + (i * 0.05))

    # Option states
    token_ce = "11111"
    token_pe = "22222"
    engine.token_states[token_ce] = TokenState(24500.0, "CE", token_ce)
    engine.token_states[token_pe] = TokenState(24500.0, "PE", token_pe)

    for i in range(0, 360, 30):
        t = now - (360 - i)
        engine.token_states[token_ce].add(Snapshot(ts=t, ltp=120.0 + (i * 0.1), oi=1000000.0 + (i * 1000), volume=500000.0 + (i * 5000)), 1200)
        engine.token_states[token_pe].add(Snapshot(ts=t, ltp=80.0 - (i * 0.1), oi=1200000.0 + (i * 1500), volume=600000.0 + (i * 6000)), 1200)

    # 5. Build snapshot payload and verify schema
    payload = engine._build_snapshot_payload()
    print("\n================ SNAPSHOT PAYLOAD STRUCTURE ================")
    print("Type:", payload.get("type"))
    print("Timestamp:", payload.get("timestamp"))
    print("Spot Price:", payload.get("spotPrice"))
    print("ATM Strike:", payload.get("atmStrike"))
    print("Market Signal:", json.dumps(payload.get("marketSignal"), indent=2))
    print("Data Rows Count:", len(payload.get("data", [])))
    if payload.get("data"):
        first_row = payload["data"][0]
        print("Sample Row Keys:", list(first_row.keys()))
        print("Sample Row:", json.dumps(first_row, indent=2))

    assert "marketSignal" in payload
    assert "direction" in payload["marketSignal"]
    assert "score" in payload["marketSignal"]
    assert "confidence" in payload["marketSignal"]
    assert "structure5m" in payload["marketSignal"]
    assert "impulse3m" in payload["marketSignal"]
    assert "execution1m" in payload["marketSignal"]
    assert "oiFlow" in payload["marketSignal"]
    assert "relativeVolume" in payload["marketSignal"]
    assert "breakdown" in payload["marketSignal"]
    assert len(payload["data"]) == 2

    # Verify that payload is 100% JSON-serializable
    json_serialized = json.dumps(payload)
    assert len(json_serialized) > 0
    print("\n[OK] JSON Serialization Verified! Total Payload Length:", len(json_serialized), "bytes")
    print("[OK] ALL API AND WEBSOCKET SCHEMA TESTS PASSED!")

if __name__ == "__main__":
    asyncio.run(test_api_and_websocket())
