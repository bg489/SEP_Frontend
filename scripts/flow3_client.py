"""Desktop companion for the local Flow 3 bridge. Uses the existing worker API."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
from types import SimpleNamespace

import flow3_carla as carla
import campaign_worker as api
from carla_recorder import infra_failed_telemetry


def pinned_config(base, campaign_id):
    _, campaign = api.request(base, "GET", f"/api/v1/campaigns/{campaign_id}")
    _, configs = api.request(base, "GET", "/api/v1/oracle-configs")
    config = next((c for c in configs if c["id"] == campaign.get("oracleConfigId")), None)
    if not config or campaign["id"].lower() != campaign_id.lower():
        raise ValueError("Missing pinned campaign Oracle")
    carla.CampaignChecks(config)  # Validate before registering or claiming any work.
    return config


def capture(job_path):
    job = Path(job_path)
    try:
        package, options = json.loads((job / "request.json").read_text("utf-8"))
        recording, video = carla.record(package, **options)
        result = {"telemetry": recording, "video": video}
    except (Exception, SystemExit) as error:
        result = {"error": str(error), "configuration": isinstance(error, carla.ScenarioConfigurationError)}
    (job / "result.json").write_text(json.dumps(result), "utf-8")


def record(base, args, claim, pkg, config):
    # CARLA's native objects must not outlive a map change. Keep HTTP credentials
    # with the parent and start one isolated simulator client per run.
    run_id = claim["runId"]
    execution = pkg["resolvedContent"]["execution"]
    seconds = float(execution["timeout_s"]) + float(execution.get("warmup_s", 0))
    limit = max(180, (seconds + 40) / max(0.01, 15 * float(execution["fixed_delta_seconds"])) + 120)
    with tempfile.TemporaryDirectory(prefix="flow3-job-") as path:
        job = Path(path)
        progress, cancel = str(job / "progress.json"), str(job / "cancel")
        options = dict(host=args.host, port=args.port, tm_port=args.tm_port, out_dir=args.out,
                       run_id=run_id, profile=claim.get("sutBehavior") or "normal",
                       sut_type=claim.get("sutType") or "behavior_agent", seed=claim.get("seed"),
                       oracle_config=config, progress_path=progress, cancel_path=cancel)
        (job / "request.json").write_text(json.dumps([pkg, options]), "utf-8")
        stop = threading.Event()
        monitors = [threading.Thread(target=fn, args=(base, run_id, file, stop), daemon=True)
                    for fn, file in [(api.publish_live_progress, progress), (api.watch_cancel, cancel)]]
        for task in monitors:
            task.start()
        try:
            env = os.environ.copy()
            env.pop("ASX_ACCESS_TOKEN", None)
            subprocess.run([sys.executable, "-B", "-u", __file__, "--capture", path],
                           env=env, timeout=limit, check=True,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        finally:
            stop.set()
            for task in monitors:
                task.join(timeout=2)
        result = json.loads((job / "result.json").read_text("utf-8"))
        if "error" in result:
            error = carla.ScenarioConfigurationError if result["configuration"] else RuntimeError
            raise error(result["error"])
        return Path(result["telemetry"]).read_text("utf-8"), result["video"]


def run_one(base, args, claim, config):
    run_id = claim["runId"]
    version = claim["scenarioVersionId"]
    print(f"claimed {run_id}  version={version}")
    video, retryable = None, True
    try:
        package = api.fetch_package(base, version)
        try:
            carla.validate_execution_package(package, claim.get("sutType") or "behavior_agent")
        except ValueError as error:
            raise carla.ScenarioConfigurationError(str(error)) from error
        town = api.require_installed_map(args.carla_root, package["map"]["name"])
        api.ensure_carla(args, boot_map=town)
        if api.cancel_requested(base, run_id):
            raise api.RunCancelled("Campaign cancelled during startup.")
        api.mark_running(base, run_id)
        print(f"  status → Running on {town}")
        telemetry, video = record(base, args, claim, package, config)
    except (Exception, SystemExit) as error:
        cancelled = isinstance(error, api.RunCancelled) or api.cancel_requested(base, run_id)
        retryable = not cancelled and not isinstance(error, carla.ScenarioConfigurationError)
        telemetry = infra_failed_telemetry(run_id, str(error), outcome="CANCELLED" if cancelled else "INFRA_FAILED")
    result = api.put_telemetry(base, run_id, telemetry)
    if video and (result.get("status") == "Cancelled" or result.get("verdict") in ("PASS", "FAIL", "ERROR")):
        try:
            api.put_video(base, run_id, video)
        except Exception as error:
            print(f"  Video upload failed: {error}", file=sys.stderr)
    if retryable and api.is_infra_result(result) and claim.get("infraRetryCount", 0) < claim.get("maxInfraRetries", 3):
        try:
            api.requeue_infra(base, run_id)
        except api.WorkerHttpError as error:
            print(f"  Retry unavailable: {error}", file=sys.stderr)


def main(campaign_id, directory):
    base = os.environ["ASX_API"].rstrip("/")
    args = SimpleNamespace(carla_root=os.environ["CARLA_ROOT"], out=directory, host="localhost",
                           port=None, tm_port=8000, worker_name="", fixture=None, poll=3,
                           windowed=True, boot_map="", carla_boot_timeout=180)
    if not api.discover_installed_maps(args.carla_root):
        raise RuntimeError("No supported CARLA maps installed")
    args.port = api.resolve_carla_port(args)
    config = pinned_config(base, campaign_id)
    worker_id = api.register_worker(base, args)
    api.heartbeat(base, worker_id, args)
    stop = threading.Event()

    def heartbeat():
        while not stop.wait(20):
            try:
                api.heartbeat(base, worker_id, args)
            except Exception as error:
                print(f"  Heartbeat failed: {error}", file=sys.stderr)

    threading.Thread(target=heartbeat, daemon=True).start()
    threading.Thread(target=api.monitor_connection_tests, args=(base, worker_id, args, stop), daemon=True).start()
    print(f"  registered worker: {worker_id}")
    try:
        while True:
            claim = api.claim(base, campaign_id, worker_id)
            if not claim:
                time.sleep(args.poll)
                continue
            run_one(base, args, claim, config)
            print("  cooldown 15s before next run...")
            time.sleep(15)
    finally:
        stop.set()


if __name__ == "__main__":
    if sys.argv[1] == "--capture":
        capture(sys.argv[2])
    else:
        main(*sys.argv[1:3])
