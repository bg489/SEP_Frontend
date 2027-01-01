"""Exercise the queue boundary without a live server, database or CARLA process."""
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(SCRIPTS), str(SCRIPTS.parents[1] / "Backend" / "tools"), *sys.path]):
    import flow3_client as client


class WorkerTest(unittest.TestCase):
    def test_missing_campaign_oracle_aborts_before_registering_or_claiming(self):
        with patch.dict(os.environ, ASX_API="server", CARLA_ROOT="carla"), \
                patch.object(client.api, "discover_installed_maps", return_value=["Town05"]), \
                patch.object(client.api, "resolve_carla_port", return_value=2000), \
                patch.object(client.api, "request", side_effect=[
                    (200, dict(id="campaign", oracleConfigId="selected")), (200, [dict(id="new")]),
                ]) as request, patch.object(client.api, "register_worker") as register, \
                patch.object(client.api, "claim") as claim:
            with self.assertRaisesRegex(ValueError, "Missing pinned campaign Oracle"):
                client.main("campaign", "recordings")
        self.assertEqual([call.args[1:] for call in request.call_args_list], [
            ("GET", "/api/v1/campaigns/campaign"), ("GET", "/api/v1/oracle-configs"),
        ])
        register.assert_not_called()
        claim.assert_not_called()

    def test_capture_keeps_the_access_token_in_the_parent_and_preserves_the_recording(self):
        package = dict(resolvedContent=dict(execution=dict(timeout_s=45, fixed_delta_seconds=0.05)))
        claim = dict(runId="run-1", sutType="behavior_agent", seed=7)
        config = dict(id="selected")
        evidence = '{"kind":"end","outcome":"STOPPED_ON_VIOLATION","t":20.05}\n'

        def capture(command, **options):
            self.assertNotIn("ASX_ACCESS_TOKEN", options["env"])
            self.assertEqual(command[-2], "--capture")
            client.capture(command[-1])

        with tempfile.TemporaryDirectory() as out:
            args = SimpleNamespace(host="localhost", port=2000, tm_port=8000, out=out)
            path = Path(out) / "scenario.jsonl"
            path.write_text(evidence, encoding="utf-8")
            with patch.dict(os.environ, ASX_ACCESS_TOKEN="test"), patch.object(client.subprocess, "run", capture), \
                    patch.object(client.carla, "record", return_value=(str(path), None)) as recorder:
                self.assertEqual(client.record("server", args, claim, package, config), (evidence, None))
                self.assertEqual(recorder.call_args.args, (package,))
                self.assertEqual(recorder.call_args.kwargs["oracle_config"], config)
                self.assertEqual(recorder.call_args.kwargs["run_id"], claim["runId"])
                self.assertEqual(recorder.call_args.kwargs["seed"], 7)

    def test_sends_raw_telemetry_once_and_keeps_a_pass_from_being_requeued(self):
        claim = dict(runId="run-2", scenarioVersionId="v2", sutBehavior="normal")
        config = dict(id="oracle")
        args = SimpleNamespace(carla_root="local")
        raw = '{"kind":"end","outcome":"STOPPED_ON_VIOLATION","t":27.75}\n'
        with patch.object(client, "api") as api, patch.object(client.carla, "validate_execution_package"), \
                patch.object(client, "record", return_value=(raw, None)) as record:
            api.fetch_package.return_value = {"map": {"name": "Town05_Opt"}}
            api.cancel_requested.return_value = False
            api.put_telemetry.return_value = {"verdict": "PASS"}
            api.is_infra_result.return_value = False
            client.run_one("server", args, claim, config)
            api.mark_running.assert_called_once_with("server", claim["runId"])
            record.assert_called_once_with("server", args, claim, api.fetch_package.return_value, config)
            api.put_telemetry.assert_called_once_with("server", claim["runId"], raw)
            api.requeue_infra.assert_not_called()
