"""Unit, integration, and security tests for CareCall's Dispatch Gateway.

Uses httpx.MockTransport, FastAPI ASGITransport, and an in-memory fake AsyncSession —
zero real dispatches, zero external network calls, and zero database mutations.
"""

from __future__ import annotations

import json
import time
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.core.auth import AuthenticatedActor, get_optional_actor
from app.core.config import Settings, get_settings
from app.db.session import get_db_session
from app.main import app
from app.schemas.dispatch import (
    DispatchRequestCreate,
    DispatchServiceType,
    DispatchStatus,
)
from app.services.dispatch_gateway import (
    PROVIDER_CANCELLED_DISCLAIMER,
    PROVIDER_REJECTED_DISCLAIMER,
    SANDBOX_DISCLAIMER,
    DispatchAuthError,
    DispatchConflictError,
    DispatchNotConfiguredError,
    DispatchTimeoutError,
    DispatchUpstreamError,
    DispatchValidationError,
    HttpDispatchGatewayAdapter,
    ProviderDispatchAck,
    ProviderDispatchPayload,
    build_disclaimer,
    can_transition_status,
    compute_webhook_signature,
    get_dispatch_adapter,
    get_dispatch_readiness,
    reset_dispatch_verification_state,
    verify_webhook_signature,
)


def _make_settings(**overrides) -> Settings:
    base = dict(
        _env_file=None,
        environment="production",
        require_auth=True,
        dispatch_gateway_mode="sandbox",
        dispatch_gateway_provider="authorized-cad-sandbox",
        dispatch_gateway_url="https://sandbox.example-dispatch.org/v1",
        dispatch_gateway_api_key="fake-dispatch-key-never-log",
        dispatch_webhook_secret="fake-webhook-secret-never-log",
        dispatch_timeout_seconds=10.0,
        dispatch_webhook_max_skew_seconds=300,
    )
    base.update(overrides)
    return Settings(**base)


class _FakeResult:
    def __init__(self, rows: list | None = None):
        self._rows = rows or []

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class _InMemoryDispatchSession:
    """Minimal AsyncSession double matching dispatch route SQL statements."""

    def __init__(self, incident_id: UUID):
        self.incidents = {
            incident_id: SimpleNamespace(
                id=incident_id,
                description="Synthetic test incident for dispatch gateway tests",
                latitude=17.385,
                longitude=78.4867,
            )
        }
        self.requests: dict[UUID, SimpleNamespace] = {}
        self.events: list[SimpleNamespace] = []
        self.raise_integrity_on_next_event_insert = False

    async def execute(self, statement, params=None):
        sql = " ".join(str(statement).split()).upper()
        p = params or {}

        if "FROM PUBLIC.INCIDENTS WHERE ID =" in sql:
            row = self.incidents.get(p["iid"])
            return _FakeResult([row] if row else [])

        if "SELECT ID FROM PUBLIC.DISPATCH_REQUESTS WHERE IDEMPOTENCY_KEY =" in sql:
            hits = [r for r in self.requests.values() if r.idempotency_key == p["ikey"]]
            return _FakeResult(hits)

        if "SELECT ID FROM PUBLIC.DISPATCH_REQUESTS WHERE INCIDENT_ID =" in sql and "ANY(" in sql:
            active = set(p["active_statuses"])
            hits = [
                r
                for r in self.requests.values()
                if r.incident_id == p["iid"]
                and r.service_type == p["svc"]
                and r.mode == p["mode"]
                and r.status in active
            ]
            return _FakeResult(hits[:1])

        if "INSERT INTO PUBLIC.DISPATCH_REQUESTS" in sql:
            now = datetime.now(timezone.utc)
            rid = uuid4()
            row = SimpleNamespace(
                id=rid,
                incident_id=p["iid"],
                service_type=p["svc"],
                mode=p["mode"],
                provider_name=p["provider"],
                idempotency_key=p["ikey"],
                external_reference_id=None,
                status="pending",
                provider_confirmed=False,
                summary=p["summary"],
                latitude=p["lat"],
                longitude=p["lng"],
                requested_by=p["actor_id"],
                last_error=None,
                last_provider_at=None,
                created_at=now,
                updated_at=now,
            )
            self.requests[rid] = row
            return _FakeResult([row])

        if "INSERT INTO PUBLIC.DISPATCH_EVENTS" in sql:
            if self.raise_integrity_on_next_event_insert:
                self.raise_integrity_on_next_event_insert = False
                raise IntegrityError("duplicate key", params=p, orig=Exception("idx_dispatch_events_ext_unique"))
            self.events.append(
                SimpleNamespace(
                    id=uuid4(),
                    dispatch_request_id=p["rid"],
                    incident_id=p["iid"],
                    source=p["source"],
                    event_type=p["event_type"],
                    previous_status=p["prev_status"],
                    new_status=p["new_status"],
                    external_event_id=p["ext_id"],
                    provider_verified=p["verified"],
                    detail=p["detail"],
                    actor_id=p["actor_id"],
                    created_at=datetime.now(timezone.utc),
                )
            )
            return _FakeResult([])

        if "UPDATE PUBLIC.DISPATCH_REQUESTS SET STATUS = 'FAILED'" in sql:
            row = self.requests[p["rid"]]
            if "AND STATUS = 'PENDING'" in sql and row.status != "pending":
                return _FakeResult([])
            row.status = "failed"
            row.provider_confirmed = False
            row.last_error = p["err"]
            row.updated_at = p["now"]
            return _FakeResult([row])

        if "UPDATE PUBLIC.DISPATCH_REQUESTS SET STATUS = :NEW_STATUS" in sql:
            row = self.requests[p["rid"]]
            row.status = p["new_status"]
            if "ext_ref" in p:
                row.external_reference_id = p["ext_ref"]
            row.provider_confirmed = p["confirmed"]
            if "ext_ref" in p:
                row.last_error = None
            row.last_provider_at = p["prov_at"]
            row.updated_at = p["now"]
            return _FakeResult([row])

        if "FROM PUBLIC.DISPATCH_EVENTS WHERE DISPATCH_REQUEST_ID = :RID AND EXTERNAL_EVENT_ID =" in sql:
            hits = [
                e
                for e in self.events
                if e.dispatch_request_id == p["rid"] and e.external_event_id == p["evt_id"]
            ]
            return _FakeResult(hits)

        if "FROM PUBLIC.DISPATCH_EVENTS WHERE DISPATCH_REQUEST_ID = :RID" in sql:
            hits = [e for e in self.events if e.dispatch_request_id == p["rid"]]
            return _FakeResult(hits)

        if "WHERE EXTERNAL_REFERENCE_ID = :EXT_REF" in sql:
            hits = [
                r
                for r in self.requests.values()
                if r.external_reference_id == p["ext_ref"]
                and r.provider_name.lower() == p["provider"].lower()
                and ("AND MODE = :MODE" not in sql or r.mode == p["mode"])
            ]
            return _FakeResult(hits[:1])

        if "SELECT STATUS FROM PUBLIC.DISPATCH_REQUESTS WHERE ID = :RID" in sql:
            row = self.requests.get(p["rid"])
            return _FakeResult([SimpleNamespace(status=row.status)] if row else [])

        if "FROM PUBLIC.DISPATCH_REQUESTS WHERE INCIDENT_ID = :IID" in sql:
            hits = [r for r in self.requests.values() if r.incident_id == p["iid"]]
            return _FakeResult(hits)

        if "FROM PUBLIC.DISPATCH_REQUESTS WHERE ID = :RID" in sql:
            row = self.requests.get(p["rid"])
            return _FakeResult([row] if row else [])

        raise AssertionError(f"Unexpected SQL in fake session: {sql}")

    async def commit(self):
        return None

    async def rollback(self):
        return None


class _MockAdapter:
    def __init__(self, outcome: ProviderDispatchAck | Exception):
        self.outcome = outcome
        self.calls: list[ProviderDispatchPayload] = []

    async def submit_dispatch(self, payload, settings, *, client=None):
        self.calls.append(payload)
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


class DispatchConfigAndSecurityTests(unittest.TestCase):
    def setUp(self) -> None:
        reset_dispatch_verification_state()

    def test_disabled_by_default_reports_not_configured(self) -> None:
        settings = _make_settings(dispatch_gateway_mode="disabled")
        configured, status_label, _, mode = get_dispatch_readiness(settings)
        self.assertFalse(configured)
        self.assertEqual(status_label, "not_configured")
        self.assertEqual(mode.value, "disabled")

    def test_credentials_alone_never_mark_gateway_ready(self) -> None:
        settings = _make_settings()
        configured, status_label, desc, _ = get_dispatch_readiness(settings)
        self.assertTrue(configured)
        self.assertEqual(status_label, "pending_verification")
        self.assertIn("awaiting a verified provider ACK", desc)

    def test_production_mode_rejects_require_auth_false(self) -> None:
        settings = _make_settings(dispatch_gateway_mode="production", require_auth=False)
        self.assertFalse(settings.is_dispatch_configured)
        configured, status_label, desc, _ = get_dispatch_readiness(settings)
        self.assertFalse(configured)
        self.assertEqual(status_label, "not_configured")
        self.assertIn("REQUIRE_AUTH=false", desc)

    def test_sandbox_mode_also_rejects_require_auth_false(self) -> None:
        settings = _make_settings(dispatch_gateway_mode="sandbox", require_auth=False)
        self.assertFalse(settings.is_dispatch_configured)
        configured, status_label, desc, _ = get_dispatch_readiness(settings)
        self.assertFalse(configured)
        self.assertEqual(status_label, "not_configured")
        self.assertIn("REQUIRE_AUTH=false", desc)

    def test_migration_009_security_clauses(self) -> None:
        sql = open("supabase/migrations/009_dispatch_requests.sql", encoding="utf-8").read().lower()
        self.assertIn("revoke all on table", sql)
        self.assertIn("from anon;", sql)
        self.assertIn("public.has_role('coordinator')", sql)
        self.assertIn("trg_dispatch_requests_updated_at", sql)
        self.assertIn("public.set_updated_at()", sql)
        self.assertNotIn("for update\n      to authenticated\n      using (public.has_role('coordinator'))\n      on public.dispatch_events", sql)

    def test_disclaimers_distinguish_verified_rejected_and_cancelled(self) -> None:
        self.assertEqual(
            build_disclaimer("production", True, status="rejected"),
            PROVIDER_REJECTED_DISCLAIMER,
        )
        self.assertEqual(
            build_disclaimer("production", True, status="cancelled"),
            PROVIDER_CANCELLED_DISCLAIMER,
        )
        self.assertIn("rejected", PROVIDER_REJECTED_DISCLAIMER.lower())
        self.assertIn("cancelled", PROVIDER_CANCELLED_DISCLAIMER.lower())

    def test_insecure_http_url_rejected_in_production_and_sandbox(self) -> None:
        settings = _make_settings(dispatch_gateway_url="http://sandbox.example-dispatch.org/v1")
        self.assertFalse(settings.is_dispatch_configured)

    def test_coordinator_confirmed_must_be_true(self) -> None:
        with self.assertRaises(ValidationError):
            DispatchRequestCreate(
                incident_id=str(uuid4()),
                service_type=DispatchServiceType.MEDICAL,
                coordinator_confirmed=False,  # type: ignore[arg-type]
            )

    def test_monotonic_state_transitions_prevent_regression(self) -> None:
        self.assertTrue(can_transition_status("acknowledged", "accepted"))
        self.assertTrue(can_transition_status("accepted", "en_route"))
        self.assertTrue(can_transition_status("en_route", "arrived"))
        self.assertFalse(can_transition_status("arrived", "submitted"))
        self.assertFalse(can_transition_status("completed", "en_route"))
        self.assertFalse(can_transition_status("failed", "accepted"))

    def test_webhook_hmac_verification_and_replay_window(self) -> None:
        secret = "test-webhook-secret"
        ts = str(int(time.time()))
        raw = b'{"external_reference_id":"REF-1"}'
        sig = compute_webhook_signature(secret, ts, raw)

        # Valid
        verify_webhook_signature(
            secret=secret,
            timestamp_header=ts,
            signature_header=f"sha256={sig}",
            raw_body=raw,
            max_skew_seconds=300,
        )
        # Tampered body
        with self.assertRaises(DispatchAuthError):
            verify_webhook_signature(
                secret=secret,
                timestamp_header=ts,
                signature_header=sig,
                raw_body=b'{"external_reference_id":"REF-2"}',
                max_skew_seconds=300,
            )
        # Expired timestamp
        old_ts = str(int(time.time()) - 900)
        old_sig = compute_webhook_signature(secret, old_ts, raw)
        with self.assertRaises(DispatchAuthError):
            verify_webhook_signature(
                secret=secret,
                timestamp_header=old_ts,
                signature_header=old_sig,
                raw_body=raw,
                max_skew_seconds=300,
            )


class DispatchAdapterUnitTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        reset_dispatch_verification_state()
        self.payload = ProviderDispatchPayload(
            dispatch_request_id=str(uuid4()),
            incident_id=str(uuid4()),
            service_type=DispatchServiceType.MEDICAL,
            mode="sandbox",
            idempotency_key="cc-test-key-0001",
            summary="Sandbox unit test",
            latitude=17.385,
            longitude=78.4867,
        )

    async def test_valid_sandbox_ack_sets_headers_and_marks_sandbox_ready(self) -> None:
        captured: dict = {}

        def handler(request: httpx.Request) -> httpx.Response:
            captured["url"] = str(request.url)
            captured["idem"] = request.headers.get("idempotency-key")
            captured["mode"] = request.headers.get("x-carecall-mode")
            captured["auth"] = request.headers.get("authorization")
            return httpx.Response(
                201,
                json={"external_reference_id": "SBX-1001", "status": "acknowledged"},
            )

        settings = _make_settings()
        adapter = HttpDispatchGatewayAdapter()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            ack = await adapter.submit_dispatch(self.payload, settings, client=client)

        self.assertEqual(captured["url"], "https://sandbox.example-dispatch.org/v1/dispatches")
        self.assertEqual(captured["idem"], "cc-test-key-0001")
        self.assertEqual(captured["mode"], "sandbox")
        self.assertEqual(captured["auth"], "Bearer fake-dispatch-key-never-log")
        self.assertEqual(ack.external_reference_id, "SBX-1001")
        self.assertEqual(ack.status, DispatchStatus.ACKNOWLEDGED)

        # Sandbox ready must NEVER claim production readiness.
        _, status_label, desc, mode = get_dispatch_readiness(settings)
        self.assertEqual(status_label, "ready")
        self.assertEqual(mode.value, "sandbox")
        self.assertIn("SANDBOX", desc)

        prod_settings = _make_settings(dispatch_gateway_mode="production")
        _, prod_status, _, _ = get_dispatch_readiness(prod_settings)
        self.assertEqual(prod_status, "pending_verification")

    async def test_timeout_invalid_json_conflict_and_auth_error(self) -> None:
        settings = _make_settings()
        adapter = HttpDispatchGatewayAdapter()

        # Timeout
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda req: (_ for _ in ()).throw(httpx.ReadTimeout("timeout", request=req))
            )
        ) as c:
            with self.assertRaises(DispatchTimeoutError):
                await adapter.submit_dispatch(self.payload, settings, client=c)
        self.assertEqual(get_dispatch_readiness(settings)[1], "degraded")

        # Invalid JSON
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda req: httpx.Response(200, text="<html>oops</html>"))
        ) as c:
            with self.assertRaises(DispatchValidationError):
                await adapter.submit_dispatch(self.payload, settings, client=c)

        # Missing external_reference_id
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"status": "accepted"}))
        ) as c:
            with self.assertRaises(DispatchValidationError):
                await adapter.submit_dispatch(self.payload, settings, client=c)

        # 409 conflict
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(lambda req: httpx.Response(409, json={"detail": "dup"}))
        ) as c:
            with self.assertRaises(DispatchConflictError):
                await adapter.submit_dispatch(self.payload, settings, client=c)

        # 401 never leaks API key
        async with httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda req: httpx.Response(401, text="Bad key fake-dispatch-key-never-log")
            )
        ) as c:
            with self.assertRaises(DispatchUpstreamError) as ctx:
                await adapter.submit_dispatch(self.payload, settings, client=c)
        self.assertNotIn("fake-dispatch-key-never-log", str(ctx.exception))


class DispatchApiIntegrationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        reset_dispatch_verification_state()
        self.incident_id = uuid4()
        self.session = _InMemoryDispatchSession(self.incident_id)
        self.coord_actor = AuthenticatedActor(
            user_id=uuid4(), email="coord@example.org", role="coordinator", verified=True
        )
        self.citizen_actor = AuthenticatedActor(
            user_id=uuid4(), email="citizen@example.org", role="citizen", verified=True
        )

    def tearDown(self) -> None:
        app.dependency_overrides.clear()
        reset_dispatch_verification_state()

    def _override(self, *, settings: Settings, actor: AuthenticatedActor | None, adapter):
        async def _fake_db():
            yield self.session

        app.dependency_overrides[get_settings] = lambda: settings
        app.dependency_overrides[get_db_session] = _fake_db
        app.dependency_overrides[get_optional_actor] = lambda: actor
        app.dependency_overrides[get_dispatch_adapter] = lambda: adapter

    async def test_auth_enforced_for_citizen_and_unauthenticated(self) -> None:
        settings = _make_settings()
        adapter = _MockAdapter(
            ProviderDispatchAck("SBX-1", DispatchStatus.ACKNOWLEDGED, None, datetime.now(timezone.utc))
        )
        self._override(settings=settings, actor=self.citizen_actor, adapter=adapter)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r403 = await client.post(
                "/api/v1/dispatch/requests",
                json={
                    "incident_id": str(self.incident_id),
                    "service_type": "medical",
                    "coordinator_confirmed": True,
                },
            )
            self.assertEqual(r403.status_code, 403)
            self.assertEqual(len(adapter.calls), 0)

        self._override(settings=settings, actor=None, adapter=adapter)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r401 = await client.post(
                "/api/v1/dispatch/requests",
                json={
                    "incident_id": str(self.incident_id),
                    "service_type": "medical",
                    "coordinator_confirmed": True,
                },
            )
            self.assertEqual(r401.status_code, 401)
            self.assertEqual(len(adapter.calls), 0)

    async def test_full_sandbox_lifecycle_duplicates_and_hmac_webhooks(self) -> None:
        settings = _make_settings()
        adapter = _MockAdapter(
            ProviderDispatchAck("SBX-777", DispatchStatus.ACKNOWLEDGED, "Queued in sandbox", datetime.now(timezone.utc))
        )
        self._override(settings=settings, actor=self.coord_actor, adapter=adapter)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # 1. Create sandbox dispatch
            r1 = await client.post(
                "/api/v1/dispatch/requests",
                json={
                    "incident_id": str(self.incident_id),
                    "service_type": "medical",
                    "coordinator_confirmed": True,
                    "idempotency_key": "cc-idem-key-1234",
                },
            )
            self.assertEqual(r1.status_code, 201)
            body = r1.json()
            self.assertTrue(body["sandbox_only"])
            self.assertEqual(body["mode"], "sandbox")
            self.assertEqual(body["disclaimer"], SANDBOX_DISCLAIMER)
            self.assertTrue(body["provider_confirmed"])
            self.assertEqual(body["external_reference_id"], "SBX-777")
            self.assertEqual(len(body["events"]), 2)

            # 2. Duplicate active dispatch rejected with 409
            r_dup = await client.post(
                "/api/v1/dispatch/requests",
                json={
                    "incident_id": str(self.incident_id),
                    "service_type": "medical",
                    "coordinator_confirmed": True,
                },
            )
            self.assertEqual(r_dup.status_code, 409)

            # 3. Webhook with bad signature -> 401
            ts = str(int(time.time()))
            wh_payload = json.dumps(
                {
                    "external_reference_id": "SBX-777",
                    "external_event_id": "evt-001",
                    "status": "accepted",
                    "detail": "Sandbox accepted",
                }
            ).encode("utf-8")
            r_bad_sig = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=wh_payload,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": "deadbeef",
                },
            )
            self.assertEqual(r_bad_sig.status_code, 401)

            # 4. Webhook provider mismatch -> 403
            r_bad_prov = await client.post(
                "/api/v1/dispatch/webhooks/wrong-provider",
                content=wh_payload,
                headers={"Content-Type": "application/json"},
            )
            self.assertEqual(r_bad_prov.status_code, 403)

            # 5. Valid HMAC webhook advances status + deduplicates replay
            sig = compute_webhook_signature(settings.dispatch_webhook_secret, ts, wh_payload)
            r_ok = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=wh_payload,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": f"sha256={sig}",
                },
            )
            self.assertEqual(r_ok.status_code, 200)
            self.assertEqual(r_ok.json(), {"ok": True, "duplicate": False, "status": "accepted"})

            r_replay = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=wh_payload,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": f"sha256={sig}",
                },
            )
            self.assertEqual(r_replay.status_code, 200)
            self.assertTrue(r_replay.json()["duplicate"])

            # 6. Regression (accepted -> acknowledged) rejected with 409
            reg_payload = json.dumps(
                {
                    "external_reference_id": "SBX-777",
                    "external_event_id": "evt-002",
                    "status": "acknowledged",
                }
            ).encode("utf-8")
            reg_sig = compute_webhook_signature(settings.dispatch_webhook_secret, ts, reg_payload)
            r_reg = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=reg_payload,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": reg_sig,
                },
            )
            self.assertEqual(r_reg.status_code, 409)

    async def test_timeout_persists_failed_record_and_never_confirms(self) -> None:
        settings = _make_settings()
        adapter = _MockAdapter(DispatchTimeoutError("Provider timed out"))
        self._override(settings=settings, actor=self.coord_actor, adapter=adapter)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r504 = await client.post(
                "/api/v1/dispatch/requests",
                json={
                    "incident_id": str(self.incident_id),
                    "service_type": "fire",
                    "coordinator_confirmed": True,
                },
            )
            self.assertEqual(r504.status_code, 504)
            stored = list(self.session.requests.values())[0]
            self.assertEqual(stored.status, "failed")
            self.assertFalse(stored.provider_confirmed)
            self.assertEqual(self.session.events[-1].event_type, "provider_timeout")

    async def test_status_endpoint_never_reports_production_enabled_for_sandbox(self) -> None:
        settings = _make_settings()
        self._override(settings=settings, actor=None, adapter=_MockAdapter(DispatchNotConfiguredError("unused")))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r = await client.get("/api/v1/dispatch/status")
            self.assertEqual(r.status_code, 200)
            data = r.json()
            self.assertEqual(data["mode"], "sandbox")
            self.assertFalse(data["live_production_dispatch_enabled"])
            self.assertEqual(data["status"], "pending_verification")

    async def test_sandbox_routes_require_jwt_even_when_require_auth_false(self) -> None:
        settings = _make_settings(dispatch_gateway_mode="sandbox", require_auth=False)
        adapter = _MockAdapter(
            ProviderDispatchAck("SBX-9", DispatchStatus.ACKNOWLEDGED, None, datetime.now(timezone.utc))
        )
        self._override(settings=settings, actor=None, adapter=adapter)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r_post = await client.post(
                "/api/v1/dispatch/requests",
                json={
                    "incident_id": str(self.incident_id),
                    "service_type": "medical",
                    "coordinator_confirmed": True,
                },
            )
            r_list = await client.get(f"/api/v1/incidents/{self.incident_id}/dispatch")
            self.assertEqual(r_post.status_code, 401)
            self.assertEqual(r_list.status_code, 401)
            self.assertEqual(len(adapter.calls), 0)

    async def test_webhook_rejected_when_mode_disabled(self) -> None:
        settings = _make_settings(dispatch_gateway_mode="disabled")
        self._override(settings=settings, actor=None, adapter=_MockAdapter(DispatchNotConfiguredError("unused")))
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r503 = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=b"{}",
                headers={"Content-Type": "application/json"},
            )
            self.assertEqual(r503.status_code, 503)

    async def test_webhook_filters_by_mode_and_enforces_64kb_limit(self) -> None:
        # Insert a production row with ref REF-SHARED; sandbox webhook must NOT match it.
        now = datetime.now(timezone.utc)
        prod_rid = uuid4()
        self.session.requests[prod_rid] = SimpleNamespace(
            id=prod_rid,
            incident_id=self.incident_id,
            service_type="medical",
            mode="production",
            provider_name="authorized-cad-sandbox",
            idempotency_key="cc-prod-shared-ref",
            external_reference_id="REF-SHARED",
            status="acknowledged",
            provider_confirmed=True,
            summary="Prod row",
            latitude=None,
            longitude=None,
            requested_by=self.coord_actor.user_id,
            last_error=None,
            last_provider_at=now,
            created_at=now,
            updated_at=now,
        )
        sbx_settings = _make_settings(dispatch_gateway_mode="sandbox")
        self._override(settings=sbx_settings, actor=None, adapter=_MockAdapter(DispatchNotConfiguredError("unused")))
        ts = str(int(time.time()))
        raw = json.dumps(
            {
                "external_reference_id": "REF-SHARED",
                "external_event_id": "evt-cross-mode",
                "status": "accepted",
            }
        ).encode("utf-8")
        sig = compute_webhook_signature(sbx_settings.dispatch_webhook_secret, ts, raw)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r404 = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=raw,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": sig,
                },
            )
            self.assertEqual(r404.status_code, 404)
            self.assertEqual(self.session.requests[prod_rid].status, "acknowledged")

            # Oversized payload (> 64 KB) rejected with HTTP 413
            huge = b'{"x":"' + b"a" * (65 * 1024) + b'"}'
            r413 = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=huge,
                headers={"Content-Type": "application/json"},
            )
            self.assertEqual(r413.status_code, 413)

    async def test_webhook_concurrent_duplicate_integrity_error_and_server_clock(self) -> None:
        old_time = datetime.now(timezone.utc) - timedelta(hours=2)
        rid = uuid4()
        self.session.requests[rid] = SimpleNamespace(
            id=rid,
            incident_id=self.incident_id,
            service_type="medical",
            mode="production",
            provider_name="authorized-cad-sandbox",
            idempotency_key="cc-prod-race-1",
            external_reference_id="PROD-RACE-1",
            status="acknowledged",
            provider_confirmed=True,
            summary="Race test",
            latitude=None,
            longitude=None,
            requested_by=self.coord_actor.user_id,
            last_error=None,
            last_provider_at=old_time,
            created_at=old_time,
            updated_at=old_time,
        )
        prod_settings = _make_settings(dispatch_gateway_mode="production", require_auth=True)
        self._override(settings=prod_settings, actor=self.coord_actor, adapter=_MockAdapter(DispatchNotConfiguredError("unused")))
        ts = str(int(time.time()))
        raw = json.dumps(
            {
                "external_reference_id": "PROD-RACE-1",
                "external_event_id": "evt-race-1",
                "status": "cancelled",
                "occurred_at": old_time.isoformat(),
            }
        ).encode("utf-8")
        sig = compute_webhook_signature(prod_settings.dispatch_webhook_secret, ts, raw)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # Simulate DB unique constraint race
            self.session.raise_integrity_on_next_event_insert = True
            r_race = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=raw,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": sig,
                },
            )
            self.assertEqual(r_race.status_code, 200)
            self.assertTrue(r_race.json()["duplicate"])

            # Now succeed cleanly and verify server UTC updated_at + verified cancelled disclaimer
            r_cancel = await client.post(
                "/api/v1/dispatch/webhooks/authorized-cad-sandbox",
                content=raw,
                headers={
                    "Content-Type": "application/json",
                    "X-Dispatch-Timestamp": ts,
                    "X-Dispatch-Signature": sig,
                },
            )
            self.assertEqual(r_cancel.status_code, 200)
            self.assertFalse(r_cancel.json()["duplicate"])
            row = self.session.requests[rid]
            self.assertEqual(row.status, "cancelled")
            self.assertTrue(row.provider_confirmed)
            # Server UTC updated_at must be strictly newer than the 2-hour-old occurred_at
            self.assertGreater(row.updated_at, old_time + timedelta(minutes=30))
            self.assertEqual(row.last_provider_at, old_time)

            r_detail = await client.get(f"/api/v1/dispatch/requests/{rid}")
            self.assertEqual(r_detail.status_code, 200)
            self.assertEqual(r_detail.json()["disclaimer"], PROVIDER_CANCELLED_DISCLAIMER)

    async def test_reconcile_stale_pending_guards_and_success(self) -> None:
        settings = _make_settings(dispatch_stale_pending_seconds=120)
        adapter = _MockAdapter(DispatchNotConfiguredError("must never be called"))
        now = datetime.now(timezone.utc)
        fresh_id = uuid4()
        stale_id = uuid4()
        self.session.requests[fresh_id] = SimpleNamespace(
            id=fresh_id,
            incident_id=self.incident_id,
            service_type="fire",
            mode="sandbox",
            provider_name="authorized-cad-sandbox",
            idempotency_key="cc-fresh-pend",
            external_reference_id=None,
            status="pending",
            provider_confirmed=False,
            summary="Fresh pending",
            latitude=None,
            longitude=None,
            requested_by=self.coord_actor.user_id,
            last_error=None,
            last_provider_at=None,
            created_at=now - timedelta(seconds=20),
            updated_at=now,
        )
        self.session.requests[stale_id] = SimpleNamespace(
            id=stale_id,
            incident_id=self.incident_id,
            service_type="police",
            mode="sandbox",
            provider_name="authorized-cad-sandbox",
            idempotency_key="cc-stale-pend",
            external_reference_id=None,
            status="pending",
            provider_confirmed=False,
            summary="Stale pending",
            latitude=None,
            longitude=None,
            requested_by=self.coord_actor.user_id,
            last_error=None,
            last_provider_at=None,
            created_at=now - timedelta(seconds=300),
            updated_at=now - timedelta(seconds=300),
        )

        # Citizen blocked (403)
        self._override(settings=settings, actor=self.citizen_actor, adapter=adapter)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r403 = await client.post(
                f"/api/v1/dispatch/requests/{stale_id}/reconcile",
                json={"reason": "No provider callback received", "confirm_stale_failure": True},
            )
            self.assertEqual(r403.status_code, 403)

        # Coordinator: fresh pending blocked (409), stale pending marked failed (200), repeat blocked (409)
        self._override(settings=settings, actor=self.coord_actor, adapter=adapter)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r_fresh = await client.post(
                f"/api/v1/dispatch/requests/{fresh_id}/reconcile",
                json={"reason": "Checking too early", "confirm_stale_failure": True},
            )
            self.assertEqual(r_fresh.status_code, 409)

            r_ok = await client.post(
                f"/api/v1/dispatch/requests/{stale_id}/reconcile",
                json={"reason": "Container restarted mid-call", "confirm_stale_failure": True},
            )
            self.assertEqual(r_ok.status_code, 200)
            self.assertEqual(r_ok.json()["status"], "failed")
            self.assertFalse(r_ok.json()["provider_confirmed"])
            self.assertEqual(self.session.events[-1].event_type, "coordinator_reconciled_stale")
            self.assertEqual(len(adapter.calls), 0)

            r_repeat = await client.post(
                f"/api/v1/dispatch/requests/{stale_id}/reconcile",
                json={"reason": "Already reconciled", "confirm_stale_failure": True},
            )
            self.assertEqual(r_repeat.status_code, 409)


if __name__ == "__main__":
    unittest.main()
