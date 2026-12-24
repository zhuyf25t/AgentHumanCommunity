"""Single-host TP release, backup and isolated restore commands. Linux, Python 3.11+."""
from __future__ import annotations

import base64
import contextlib
import hashlib
import http.client
import io
import json
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import BinaryIO, Iterator

ROOT = Path("/srv/ahc-tp")
LAB = Path("/srv/ahc-tp-rehearsal")
HERE = Path(__file__).absolute().parent.parent
STATE = ROOT / "state"
ASSETS = ROOT / "assets"
CONFIG = ROOT / "config"
GATE = ROOT / "gate"
BACKUPS = ROOT / "backups"
SHA = r"(?:[a-f0-9]{40}|[a-f0-9]{64})"
HASH = r"[a-f0-9]{64}"
DUMP = r"\d{8}T\d{6}Z-(daily|before-release|before-switch)-[0-9a-f]{12}"
DOCKER = ["docker", "--host", "unix:///var/run/docker.sock"]
ENV = {"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8"}
DEPLOY = {"backend.Dockerfile", "compose.yaml", "Caddyfile", "operations.py",
          "release.sh", "restore.sh", "backup.sh"}
CONTENTS = {"COMMIT", "LICENSE", "ahc-lan.jar", "ahc-lan.zip", "docs/RUNBOOK.md",
            "default-assets/ready.json", "default-assets/staging/manifest.json",
            *("deploy/" + f for f in DEPLOY)}
TABLES = set("""accounts conversations human_sessions agent_links pairing_codes
account_bans player_cards avatars friendships blocks invitations missed_requests
social_invite_receipts circles messages conversation_reads conversation_clears agent_settings
card_proposals reports global_mutes circle_members groups group_members
flyway_schema_history""".split())
# Backups can precede V3. The two archives exist only if the corresponding release retired data.
V2_TABLES = TABLES | {"circle_arrivals"}
CATALOGS = (TABLES, TABLES | {"retired_v1"}, TABLES | {"retired_v2"},
            TABLES | {"retired_v1", "retired_v2"}, V2_TABLES, V2_TABLES | {"retired_v1"})
SKILL = {"SKILL.md", "ahc-mcp.mjs", "ahc.mjs", "tools.json"}
ASSET = (r"(?:campus\.json|ATTRIBUTION\.md|scenes/[a-z0-9-]+/map\.tmj|public/(?:"
         r"atlas/(?:campus\.png|regions\.json)|characters/characters\.(?:json|png)|"
         r"scenes/[a-z0-9-]+/(?:map\.tmj|portals\.json|ground\.png|foreground\.png|inspect\.json)))")
DB_VERSION = "SELECT current_setting('server_version_num'),system_identifier FROM pg_control_system()"
CATALOG = """SELECT CASE WHEN n.nspname='public' THEN c.relname::text ELSE n.nspname||'.'||c.relname END
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema'
AND c.relkind IN ('r','p','f','v','m') ORDER BY 1"""
TARGET = """SELECT current_database(), current_user,
  NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls),
  has_schema_privilege(current_user,'public','CREATE'),
  EXISTS(SELECT 1 FROM pg_extension WHERE extname='citext' AND extnamespace='public'::regnamespace)
  FROM pg_roles WHERE rolname=current_user"""
HISTORY = """SELECT installed_rank,version,checksum,success
             FROM flyway_schema_history ORDER BY installed_rank"""
AUDIT = """SELECT
 NOT EXISTS(SELECT 1 FROM human_sessions s LEFT JOIN accounts a ON s.account_id=a.id
              WHERE a.id IS NULL OR octet_length(s.token_hash)<>32),
 NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public'
              AND table_name='player_cards' AND column_name IN ('college','campus_identity')),
 NOT EXISTS(SELECT 1 FROM player_cards p LEFT JOIN accounts a ON a.id=p.account_id
              WHERE a.id IS NULL OR btrim(p.display_name)=''),
 NOT EXISTS(SELECT 1 FROM messages GROUP BY conversation_id HAVING min(seq)<1 OR count(*)<>count(DISTINCT seq)),
 NOT EXISTS(SELECT 1 FROM messages m LEFT JOIN conversations c ON c.id=m.conversation_id
              WHERE c.id IS NULL OR btrim(m.body)=''),
 NOT EXISTS(SELECT 1 FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated)"""


class Refused(RuntimeError):
    """Only these fixed, non-sensitive diagnostics are suitable for the operator log."""


def require(ok: object, reason: str) -> None:
    if not ok:
        raise Refused(reason)


def utc() -> str:
    return datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")


def checked(path: Path, *, directory: bool = False, private: bool = False) -> Path:
    info = path.lstat()
    require(path.resolve(strict=True) == path.absolute(), "Linked or non-canonical path")
    require(stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1,
            "Unexpected file type or hard link")
    if private:
        require(info.st_uid == os.geteuid() and not info.st_mode & 0o077, "Require private operator ownership")
    return path


def sha(path: Path) -> str:
    with checked(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, item in pairs:
        require(key not in result, "Duplicate JSON property")
        result[key] = item
    return result


def decode(data: bytes) -> dict:
    value = json.loads(data, object_pairs_hook=unique)
    require(isinstance(value, dict), "Invalid JSON object")
    return value


def read(path: Path, *, private: bool = False) -> dict:
    return decode(checked(path, private=private).read_bytes())


def atomic(path: Path, data: dict, *, owner: int | None = None) -> None:
    checked(path.parent, directory=True)
    if path.is_symlink() or path.exists():
        checked(path)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temp:
        json.dump(data, temp, sort_keys=True, separators=(",", ":"))
        temp.flush()
        if owner is not None:
            os.fchown(temp.fileno(), owner, owner)
        os.fsync(temp.fileno())
    os.replace(temp.name, path)
    fd = os.open(path.parent, os.O_DIRECTORY | os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


@contextlib.contextmanager
def lock(home: Path) -> Iterator[None]:
    import fcntl
    state = checked(home / "state", directory=True, private=True)
    token = state / "operation.lock"
    with os.fdopen(os.open(token, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600), "r+") as stream:
        checked(token, private=True)
        fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def command(args: list[str], *, env: dict | None = None, data: bytes | None = None,
            source: BinaryIO | None = None, sink: BinaryIO | None = None, timeout: int = 120) -> bytes:
    # Do not inherit ambient Docker contexts, Compose overrides or PostgreSQL variables.
    proc = subprocess.run(args, env=env or ENV, stdin=source if data is None else None,
                          input=data, stdout=sink or subprocess.PIPE, stderr=subprocess.DEVNULL,
                          check=False, timeout=timeout)
    require(proc.returncode == 0, "Command failed: " + Path(args[0]).name)
    return proc.stdout or b""


def listed(folder: Path) -> set[str]:
    names = set()
    for item in folder.rglob("*"):
        checked(item, directory=item.is_dir())
        if item.is_file():
            names.add(item.relative_to(folder).as_posix())
    return names


def manifest(directory: Path) -> tuple[str, set[str]]:
    obj = read(checked(directory, directory=True) / "manifest.json")
    require(set(obj) == {"campus", "release", "files"} and obj["campus"] == "thu", "Wrong campus")
    release_id = hashlib.sha256()

    def field(text: str) -> None:
        raw = text.encode("utf-8")
        release_id.update(len(raw).to_bytes(4, "big") + raw)

    field(obj["campus"])
    names = set()
    for entry in sorted(obj["files"], key=lambda row: row["path"]):
        name = entry["path"]
        require(set(entry) == {"path", "length", "sha256"} and re.fullmatch(ASSET, name) and name not in names,
                "Invalid asset path")
        names.add(name)
        actual = checked(directory / name)
        require(actual.stat().st_size == entry["length"] > 0 and sha(actual) == entry["sha256"],
                "Asset length or digest mismatch")
        for part in (name, str(entry["length"]), entry["sha256"]):
            field(part)
    require({"campus.json", "ATTRIBUTION.md", "public/atlas/campus.png",
             "public/characters/characters.png"} <= names and names | {"manifest.json"} == listed(directory),
            "Incorrect asset file set")
    release = "rel-" + release_id.hexdigest()
    require(release == obj["release"], "Incorrect asset release ID")
    return release, names


def verify_release(home: Path, commit: str) -> Path:
    require(re.fullmatch(SHA, commit), "Use a full Git commit ID")
    folder = checked(home / "releases" / commit, directory=True)
    sums = checked(folder / "SHA256SUMS")
    trusted = checked(home / "config/trusted" / (commit + ".sha256"), private=True).read_text().strip()
    require(sha(sums) == trusted, "Untrusted release manifest")
    names = set()
    for line in sums.read_text(encoding="utf-8").splitlines():
        checksum, name = line.split("  ", 1)
        require(name not in names and (name in CONTENTS or re.fullmatch("default-assets/staging/" + ASSET, name)),
                "Unknown or duplicate release file")
        require(sha(folder / name) == checksum, "Release file digest mismatch")
        names.add(name)
    require(CONTENTS <= names and names | {"SHA256SUMS"} == listed(folder), "Unexpected release contents")
    require((folder / "COMMIT").read_text().strip() == commit, "Mismatched commit")
    release, _ = manifest(folder / "default-assets/staging")
    require(read(folder / "default-assets/ready.json") == {"release": release}, "Invalid default asset pointer")
    return folder


def snapshot(root: Path) -> dict:
    require(not os.path.lexists(root / "candidate.json"), "Finish the pending asset installation")
    state = read(root / "active.json")
    require(set(state) == {"slot", "release", "zones", "pending"} and state["slot"] in ("a", "b")
            and state["pending"] == [] and isinstance(state["zones"], dict)
            and all(zone["kind"] in ("Open", "Closed") for zone in state["zones"].values()),
            "Invalid active slot or pending maintenance")
    directory = root / state["slot"]
    release, _ = manifest(directory)
    zone_ids = {item["id"] for item in read(directory / "campus.json")["zones"]}
    require(set(state["zones"]) == zone_ids, "Control record has missing or unknown zones")
    require(release == state["release"], "Asset control record does not match the active slot")
    return {"campus": "thu", "active": state, "manifest": sha(directory / "manifest.json")}


def install_first(folder: Path) -> None:
    require(not list(checked(ASSETS, directory=True).iterdir()), "Initial installation requires an empty asset root")
    require(ASSETS.stat().st_uid == 10001 and ASSETS.stat().st_mode & 0o077 == 0, "Invalid asset permissions")
    source = folder / "default-assets/staging"
    release, _ = manifest(source)
    staged = ASSETS / "a"
    shutil.copytree(source, staged)
    require(manifest(staged)[0] == release, "Staged asset verification failed")
    for path in [staged, *staged.rglob("*")]:
        os.chown(path, 10001, 10001)
        path.chmod(0o700 if path.is_dir() else 0o400)
    atomic(ASSETS / "candidate.json", {"slot": "a", "release": release}, owner=10001)


@dataclass(frozen=True)
class Version:
    commit: str
    folder: Path
    env: dict
    cluster: str
    config_hash: str
    image: str
    offsite: str | None

    def compose(self, *args: str, timeout: int = 120) -> str:
        return command(DOCKER + ["compose", "--env-file", "/dev/null", "-p", "ahc_tp_prod",
                       "-f", str(self.folder / "deploy/compose.yaml"), *args],
                       env=self.env, timeout=timeout).decode().strip()

    def container(self, service: str) -> str:
        identifier = self.compose("ps", "-q", service)
        require(re.fullmatch(r"[a-f0-9]{12,64}", identifier), "Expected exactly one running " + service)
        return identifier

    def record(self) -> dict:
        return {"commit": self.commit, "image": self.image, "config": self.config_hash,
                "sums": sha(self.folder / "SHA256SUMS")}


def inspect(container: str) -> dict:
    return json.loads(command(DOCKER + ["container", "inspect", container]))[0]


def image_id(tag: str) -> str:
    value = command(DOCKER + ["image", "inspect", "--format={{.Id}}", tag]).decode().strip()
    require(re.fullmatch("sha256:" + HASH, value), "Invalid local image")
    return value


def version(commit: str, *, build: bool, validate_proxy: bool = True) -> Version:
    folder = verify_release(ROOT, commit)
    config = CONFIG / (commit + ".json")
    cfg = read(config, private=True)
    require({"domain", "password", "cluster", "caddy", "postgres", "jre"} <= set(cfg)
            <= {"domain", "password", "cluster", "caddy", "postgres", "jre", "rate", "offsite"},
            "Incomplete or unknown configuration")
    require(re.fullmatch(r"(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}", cfg["domain"])
            and re.fullmatch(r"[0-9]{10,21}", cfg["cluster"]) and cfg["password"].strip()
            and all(re.fullmatch(HASH, cfg[key]) for key in ("caddy", "postgres", "jre")),
            "Invalid deployment identity or digest")
    require(type(cfg.get("rate", 30)) is int
            and 1 <= cfg.get("rate", 30) <= 2147483647, "Invalid rate setting")
    offsite = cfg.get("offsite")
    require(offsite is None or re.fullmatch(r"[a-z0-9_-]+@[a-z0-9.-]+:(?:/[a-zA-Z0-9_-]+)+", offsite),
            "Invalid off-site backup destination")
    checked(CONFIG / "pg_admin", private=True)
    env = dict(ENV, AHC_DOMAIN=cfg["domain"], AHC_DB_PASSWORD=cfg["password"], AHC_IMAGE_TAG=commit,
               AHC_CADDY_SHA256=cfg["caddy"], AHC_POSTGRES_SHA256=cfg["postgres"],
               AHC_RATE_UNAUTH_PER_MIN=str(cfg.get("rate", 30)))
    caddy = "caddy:2-alpine@sha256:" + cfg["caddy"]
    image_id(caddy)
    image_id("postgres:16-alpine@sha256:" + cfg["postgres"])
    if validate_proxy:
        command(DOCKER + ["run", "--rm", "--pull=never", "--network", "none", "-e", "AHC_DOMAIN",
                          "-v", str(folder / "deploy/Caddyfile") + ":/etc/caddy/Caddyfile:ro", caddy,
                          "caddy", "validate", "--config", "/etc/caddy/Caddyfile"], env=dict(ENV, AHC_DOMAIN=cfg["domain"]))
    tag = "ahc-tp:" + commit
    if build:
        image_id("eclipse-temurin:21-jre-jammy@sha256:" + cfg["jre"])
        with tempfile.TemporaryDirectory(dir=STATE) as context:
            shutil.copyfile(folder / "ahc-lan.jar", Path(context) / "ahc-lan.jar")
            command(DOCKER + ["build", "--pull=false", "--network=none", "--build-arg", "AHC_JRE_SHA256=" + cfg["jre"],
                              "-f", str(folder / "deploy/backend.Dockerfile"), "-t", tag, context], timeout=300)
    result = Version(commit, folder, env, cfg["cluster"], sha(config), image_id(tag), offsite)
    result.compose("config", "--quiet")
    return result


@dataclass(frozen=True)
class Database:
    container: str
    name: str
    cluster: str

    def execute(self, role: str, *args: str, source: BinaryIO | None = None,
                sink: BinaryIO | None = None, timeout: int = 60) -> bytes:
        return command(DOCKER + ["exec", "-i", "--user", "postgres", self.container, *args, "-U", role,
                                 "-d", self.name], source=source, sink=sink, timeout=timeout)

    def sql(self, statement: str, role: str = "ahc_tp") -> str:
        return self.execute(role, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", statement).decode().strip()

    def check(self, *, empty: bool) -> str:
        server, actual = self.sql(DB_VERSION, "postgres").split("|")
        require(server.startswith("16") and actual == self.cluster, "PostgreSQL cluster or version mismatch")
        require(self.sql(TARGET) == self.name + "|ahc_tp|t|t|t", "Invalid TP database, role or extension")
        tables = set(self.sql(CATALOG).splitlines())
        if empty:
            require(not tables, "Use a new empty database")
            return ""
        require(tables in CATALOGS, "Unrecognized TP schema")
        history = self.sql(HISTORY)
        rows = history.splitlines()
        version = 2 if "circle_arrivals" in tables else 3
        require(len(rows) == version and all(row.startswith(f"{i}|{i}|") and row.endswith("|t")
                for i, row in enumerate(rows, 1)),
                "Invalid Flyway history")
        return digest(history.encode())


def production(app: Version) -> Database:
    postgres = app.container("postgres")
    info = inspect(postgres)
    expected = "postgres:16-alpine@sha256:" + app.env["AHC_POSTGRES_SHA256"]
    require(info["Image"] == image_id(expected) and not info["HostConfig"]["PortBindings"]
            and set(info["NetworkSettings"]["Networks"]) == {"ahc_tp_prod_data"}, "Unexpected production database host")
    return Database(postgres, "ahc_tp", app.cluster)


def validate_archive(db: Database, dump: Path) -> None:
    with checked(dump).open("rb") as stream:
        catalog = command(DOCKER + ["exec", "-i", "--user", "postgres", db.container, "pg_restore", "--list"],
                          source=stream).decode()
    found = re.findall(r"^\d+; \d+ \d+ TABLE public ([a-z_][a-z0-9_]*) \S+$", catalog, re.M)
    require(set(found) in CATALOGS and len(found) == len(set(found))
            and re.search(r"Dumped from database version: 16\.", catalog), "Unexpected PostgreSQL archive catalog")


def replicate(destination: str, path: Path) -> None:
    # Pinned SSH host keys, SFTP mode (OpenSSH 9+), read-back and byte verification.
    remote = destination + "/" + path.name
    scp = ["scp", "-B", "-q", "-o", "StrictHostKeyChecking=yes"]
    command(scp + [str(path), remote], timeout=3600)
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        check = Path(temp) / "received"
        command(scp + [remote, str(check)], timeout=3600)
        require(sha(check) == sha(path), "Off-site verification failed")


@contextlib.contextmanager
def maintenance_lock() -> Iterator[None]:
    """Use the same lock as packAssets and ArtControl during the database snapshot."""
    mutex = checked(ASSETS, directory=True) / ".publish-lock"
    mutex.mkdir(mode=0o700)
    pid = mutex / "pid"
    try:
        with pid.open("x", encoding="ascii") as stream:
            stream.write(str(os.getpid()))
        yield
    finally:
        pid.unlink(missing_ok=True)
        mutex.rmdir()


def backup(app: Version, purpose: str) -> None:
    require(purpose in {"daily", "before-release", "before-switch"}, "Unsupported backup purpose")
    stamp = utc()
    name = stamp + "-" + purpose + "-" + secrets.token_hex(6)
    status = {"id": name, "at": stamp, "local": "pending", "offsite": "pending" if app.offsite else "disabled"}
    progress = STATE / "backup.json"
    atomic(progress, status)
    try:
        db = production(app)
        history = db.check(empty=False)
        path = checked(BACKUPS, directory=True, private=True) / (name + ".dump")
        metadata = path.with_suffix(".json")
        require(not any(os.path.lexists(p) for p in [path, metadata, path.with_suffix(".sha256")]),
                "Backup ID collision")
        with maintenance_lock():
            assets = snapshot(ASSETS)
            with tempfile.NamedTemporaryFile(dir=BACKUPS, delete=False) as stream:
                db.execute("ahc_tp", "pg_dump", "--format=custom", "--no-owner", "--no-privileges", "--schema=public",
                           sink=stream, timeout=3600)
                stream.flush()
                os.fsync(stream.fileno())
            require(assets == snapshot(ASSETS), "Resource changed during backup")
        staged = Path(stream.name)
        require(staged.stat().st_size > 0, "Empty backup")
        validate_archive(db, staged)
        require(history == db.check(empty=False), "Schema changed during backup")
        checksum = sha(staged)
        staged.rename(path)
        atomic(metadata, {"id": name, "at": stamp, "database": db.name, "cluster": db.cluster,
                          "postgres": db.sql("SHOW server_version_num"), "sha256": checksum,
                          "history": history, "app": app.record(), **assets})
        manifest = path.with_suffix(".sha256")
        with manifest.open("x", encoding="ascii") as out:
            out.write(sha(metadata) + "  " + metadata.name + "\n" + checksum + "  " + path.name + "\n")
            out.flush()
            os.fsync(out.fileno())
        status["local"] = "ok"
        if app.offsite:
            atomic(progress, status)
            for item in [path, metadata, manifest]:
                replicate(app.offsite, item)
            status["offsite"] = "ok"
        atomic(STATE / "last-backup.json", status)
        print("backup", name, "manifest", sha(manifest))
    except BaseException:
        if status["local"] == "pending":
            status["local"] = "failed"
            if app.offsite:
                status["offsite"] = "skipped"
        elif app.offsite and status["offsite"] == "pending":
            status["offsite"] = "failed"
        raise
    finally:
        atomic(progress, status)
        atomic(STATE / (name + ".json"), status)


class Stream:
    """HTTPResponse adapter for raw bytes read inside the backend container."""
    def __init__(self, raw: bytes):
        self.data = raw

    def makefile(self, mode: str) -> io.BytesIO:
        return io.BytesIO(self.data)


def internal(container: str, path: str) -> bytes:
    require(re.fullmatch(r"/[A-Za-z0-9/_\-.]*", path), "Invalid probe URL")
    raw = command(DOCKER + ["exec", container, "/bin/bash", "-ec",
                  r"""exec 3<>/dev/tcp/127.0.0.1/8080
printf 'GET %s HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n' "$1" >&3
cat <&3""", "probe", path], timeout=5)
    response = http.client.HTTPResponse(Stream(raw))
    response.begin()
    require(response.status == 200, "Backend probe failed")
    return response.read()


def external(domain: str, path: str, *, websocket: bool = False) -> bytes:
    conn = http.client.HTTPSConnection(domain, timeout=5)
    headers = {}
    expected = 200
    if websocket:
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        headers = {"Origin": "https://" + domain, "Connection": "Upgrade", "Upgrade": "websocket",
                   "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13"}
        cookie = CONFIG / "ws_session"
        if cookie.exists():
            token = checked(cookie, private=True).read_text().strip()
            require(re.fullmatch(r"[A-Za-z0-9._=~-]+", token), "Invalid monitoring token")
            headers["Cookie"] = "ahc_session=" + token
            expected = 101
        else:
            expected = 401
    try:
        conn.request("GET", path, headers=headers)
        res = conn.getresponse()
        require(res.status == expected, "HTTPS probe failed")
        if expected == 101:
            magic = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
            accept = base64.b64encode(hashlib.sha1((key + magic).encode()).digest()).decode()
            require(res.getheader("Sec-WebSocket-Accept") == accept, "Invalid WebSocket handshake")
            return b""
        return res.read()
    finally:
        conn.close()


def wait_healthy(container: str, deadline: float) -> None:
    while time.monotonic() < deadline:
        state = inspect(container)["State"]
        require(state["Running"], "Backend stopped unexpectedly")
        if state["Health"]["Status"] == "healthy":
            require(decode(internal(container, "/api/v1/health")) == {"ok": True}, "Unhealthy backend")
            return
        time.sleep(2)
    raise Refused("Backend startup timed out")


def probe(container: str, folder: Path, root: Path, release: str) -> None:
    current = snapshot(root)["active"]
    require(current["release"] == release, "Unexpected asset switch")
    require(decode(internal(container, "/assets/current.json")) == {"release": release}
            and decode(internal(container, "/api/v1/world/info"))["release"] == release, "Inconsistent world release")
    with zipfile.ZipFile(folder / "ahc-lan.jar") as jar:
        require(internal(container, "/") == jar.read("lan/web/index.html"), "Wrong home page")
        skill = internal(container, "/skill/version.json")
        require(skill == jar.read("lan/skill/version.json") and set(decode(skill)["files"]) == SKILL, "Wrong skill manifest")
        for name, checksum in decode(skill)["files"].items():
            require(digest(internal(container, "/skill/" + name)) == checksum, "Incorrect skill payload")
    directory = root / current["slot"]
    samples = {}
    for entry in read(directory / "manifest.json")["files"]:
        if entry["path"].startswith("public/"):
            path = entry["path"][7:]
            category = re.sub(r"^scenes/[^/]+/", "scenes/", path)
            samples.setdefault(category, (path, entry["sha256"]))
    require(any(key.startswith("scenes/") for key in samples), "No public scene samples")
    for path, checksum in samples.values():
        require(digest(internal(container, "/assets/" + release + "/" + path)) == checksum, "Incorrect public projection")


def public_check(app: Version, release: str) -> None:
    domain = app.env["AHC_DOMAIN"]
    with zipfile.ZipFile(app.folder / "ahc-lan.jar") as jar:
        require(external(domain, "/") == jar.read("lan/web/index.html"), "Wrong public home page")
        static = next(name for name in jar.namelist() if name.startswith("lan/web/static/") and name.endswith(".js"))
        require(external(domain, static.removeprefix("lan/web")) == jar.read(static), "Wrong public JS")
    require(decode(external(domain, "/assets/current.json")) == {"release": release}, "Public asset mismatch")
    external(domain, "/ws?view=home", websocket=True)


def phase(stage: str, commit: str, previous: str = "") -> None:
    item = {"at": utc(), "stage": stage, "commit": commit, "previous": previous, "uid": os.geteuid()}
    atomic(STATE / "phase.json", item)
    atomic(STATE / (item["at"] + "-" + secrets.token_hex(5) + ".json"), item)


def close_gate() -> None:
    checked(GATE, directory=True)
    if os.path.lexists(GATE / "open"):
        os.replace(checked(GATE / "open"), GATE / "closed")


def stop(app: Version, *, failed_candidate: bool = False) -> None:
    container = app.container("backend")
    require(inspect(container)["Image"] == app.image, "Running image does not match version record")
    app.compose("stop", "-t", "60", "backend")
    state = inspect(container)["State"]
    require(not state["Running"] and (failed_candidate or (state["ExitCode"] in (0, 143) and not state["OOMKilled"])),
            "Unclean backend shutdown")


def start(app: Version, release: str, previous: dict | None) -> None:
    deadline = time.monotonic() + 180
    app.compose("up", "-d", "--no-deps", "--pull", "never", "--force-recreate", "backend", "caddy")
    container = app.container("backend")
    require(inspect(container)["Image"] == app.image, "Unexpected running image")
    wait_healthy(container, deadline)
    probe(container, app.folder, ASSETS, release)
    production(app).check(empty=False)
    domain = app.env["AHC_DOMAIN"]
    while time.monotonic() < deadline:
        try:
            if decode(external(domain, "/api/v1/health")) == {"ok": True}:
                break
        except (OSError, Refused, http.client.HTTPException):
            pass
        time.sleep(2)
    require(time.monotonic() < deadline, "Public health check timed out")
    record = {"current": app.record(), "previous": previous}
    atomic(STATE / "candidate.json", record)
    atomic(GATE / "open", {"commit": app.commit})
    public_check(app, release)
    require(time.monotonic() < deadline, "Post-switch timeout")
    atomic(STATE / "versions.json", record)


def recorded(record: dict, *, validate_proxy: bool = True) -> Version:
    app = version(record["commit"], build=False, validate_proxy=validate_proxy)
    require(app.record() == record, "Recorded image, configuration or manifest changed")
    return app


def approved(source: str, destination: str, history: str, release: str) -> bool:
    permit = CONFIG / "compatibility" / (source + "-" + destination + ".json")
    return permit.exists() and read(permit, private=True) == {
        "from": source, "to": destination, "history": history, "release": release,
        "readable": True, "writesCompatible": True
    }


def apply(action: str, records: dict) -> None:
    current = recorded(records["current"]) if records else None
    if action == "rollback":
        require(current and records["previous"], "No previous successful version")
        candidate = recorded(records["previous"])
    else:
        require(not current or HERE.name != current.commit, "Already current")
        candidate = version(HERE.name, build=True)

    needed = 2 * sum(item.stat().st_size for item in candidate.folder.rglob("*") if item.is_file())
    db = production(candidate)
    history = db.check(empty=current is None)
    require(shutil.disk_usage(BACKUPS).free > int(db.sql("SELECT pg_database_size(current_database())"))
            and shutil.disk_usage(ROOT).free > needed, "Insufficient working or backup space")
    old = current.commit if current else ""
    if current:
        require(candidate.cluster == current.cluster and candidate.env["AHC_DOMAIN"] == current.env["AHC_DOMAIN"]
                and candidate.env["AHC_POSTGRES_SHA256"] == current.env["AHC_POSTGRES_SHA256"],
                "Database, cluster or domain changes require a separate operation")
        require(inspect(current.container("backend"))["Image"] == current.image, "Unexpected active image")
        assets = snapshot(ASSETS)
        release = assets["active"]["release"]
        require(approved(old, candidate.commit, history, release), "Missing compatibility review")
    else:
        require(not candidate.compose("ps", "-aq", "backend") and not os.path.lexists(GATE / "open"),
                "First release requires a closed, unused backend")
        release = read(candidate.folder / "default-assets/ready.json")["release"]

    phase("closing", candidate.commit, old)
    close_gate()
    stopped = attempted = False
    try:
        if current:
            stop(current)
            stopped = True
            phase("backup", candidate.commit, old)
            require(snapshot(ASSETS) == assets, "Resource changed during shutdown")
            backup(current, "before-release" if action == "apply" else "before-switch")
        else:
            install_first(candidate.folder)

        phase("starting", candidate.commit, old)
        attempted = True
        start(candidate, release, current.record() if current else None)
        phase("ready", candidate.commit, old)
    except BaseException:
        close_gate()
        phase("failure-closed", candidate.commit, old)
        if attempted:
            # Never start the old version unless every candidate process is stopped.
            if candidate.compose("ps", "-q", "backend"):
                stop(candidate, failed_candidate=True)
            require(not candidate.compose("ps", "-q", "backend"), "A candidate instance is still running")
        if stopped and current and (not attempted or approved(candidate.commit, current.commit, history, release)):
            require(db.check(empty=False) == history and snapshot(ASSETS) == assets,
                    "Data compatibility cannot be confirmed")
            phase("recovering", old, candidate.commit)
            try:
                start(current, release, records["previous"])
                phase("recovered", old, candidate.commit)
            except BaseException:
                close_gate()
                phase("recovery-failed", old, candidate.commit)
                raise
        raise


def status(records: dict) -> None:
    stage = read(STATE / "phase.json") if (STATE / "phase.json").exists() else {}
    latest = read(STATE / "last-backup.json") if (STATE / "last-backup.json").exists() else {}
    result = {"current": (records.get("current") or {}).get("commit"),
              "previous": (records.get("previous") or {}).get("commit"),
              "stage": stage.get("stage", "new"), "at": stage.get("at"),
              "lastBackup": latest.get("at"), "gate": "open" if (GATE / "open").is_file() else "closed"}
    if records:
        try:
            app = recorded(records["current"], validate_proxy=False)
            container = app.container("backend")
            result["health"] = "ok" if (inspect(container)["Image"] == app.image
                and decode(internal(container, "/api/v1/health")) == {"ok": True}
                and decode(external(app.env["AHC_DOMAIN"], "/api/v1/health")) == {"ok": True}) else "failed"
        except Exception:
            result["health"] = "failed"
    print(json.dumps(result, sort_keys=True))


def validate_restore(name: str, target: str) -> None:
    require(re.fullmatch(DUMP, name), "Unknown backup ID")
    require(re.fullmatch(r"ahc_tp_rehearsal_[a-z0-9_]{1,40}", target), "Invalid rehearsal target")


def restore(name: str, target: str) -> None:
    validate_restore(name, target)
    started = time.monotonic()
    folder = checked(LAB / "backups", directory=True, private=True)
    dump = checked(folder / (name + ".dump"), private=True)
    meta = checked(folder / (name + ".json"), private=True)
    sums = checked(folder / (name + ".sha256"), private=True)
    trusted = checked(LAB / "config/trusted" / sums.name, private=True).read_text().strip()
    require(sha(sums) == trusted and sums.read_text() ==
            sha(meta) + "  " + meta.name + "\n" + sha(dump) + "  " + dump.name + "\n",
            "Backup verification failed")
    data = read(meta)
    require(data["id"] == name and data["database"] == "ahc_tp" and data["sha256"] == sha(dump)
            and data["postgres"].startswith("16"), "Unexpected backup identity")
    source = verify_release(LAB, data["app"]["commit"])
    require(sha(source / "SHA256SUMS") == data["app"]["sums"], "Recovery release does not match source")
    art = LAB / "assets"
    require(snapshot(art) == {key: data[key] for key in ("active", "campus", "manifest")},
            "Rebuild and verify the matching offline asset release before recovery")
    cfg = read(LAB / "config/rehearsal.json", private=True)
    require(cfg["cluster"] != data["cluster"] and re.fullmatch(r"[0-9]{10,21}", cfg["cluster"])
            and cfg["password"].strip(), "Rehearsal cluster cannot be the original")
    db = Database("ahc-tp-restore-pg", target, cfg["cluster"])
    network = "ahc_tp_restore"
    info = inspect(db.container)
    net = json.loads(command(DOCKER + ["network", "inspect", network]))[0]
    require(net["Internal"] and not info["HostConfig"]["PortBindings"] and
            set(info["NetworkSettings"]["Networks"]) == {network} and
            set(net["Containers"]) == {info["Id"]}, "Restore network must be isolated")
    db.check(empty=True)
    validate_archive(db, dump)
    tag = "ahc-tp:" + data["app"]["commit"]
    require(image_id(tag) == data["app"]["image"], "Wrong rehearsal image")
    with dump.open("rb") as stream:
        db.execute("ahc_tp", "pg_restore", "--no-owner", "--no-privileges", "--exit-on-error",
                   "--single-transaction", source=stream, timeout=3600)
    require(db.check(empty=False) == data["history"] and db.sql(AUDIT) == "t|t|t|t|t|t",
            "Restored data consistency failure")
    tables = set(db.sql(CATALOG).splitlines())
    live = "phase <> 'dissolved'"
    if "circle_arrivals" in tables:
        live += " AND paused_at IS NULL"  # V2 backup
    scenes = db.sql("SELECT DISTINCT scene_id FROM circles WHERE " + live).splitlines()
    if scenes:
        campus = read(art / data["active"]["slot"] / "campus.json")
        by_scene = {item["id"]: item["zoneId"] for item in campus["scenes"]}
        require(all(scene in by_scene and data["active"]["zones"][by_scene[scene]]["kind"] == "Open"
                    for scene in scenes), "Live circle outside an open zone")
    env = dict(ENV, AHC_MODE="production", AHC_PUBLIC_ORIGIN="https://rehearsal.invalid",
               AHC_COOKIE_SECURE="true", AHC_ASSET_ROOT="/assets", AHC_SERVE_WEB="true",
               AHC_DB_URL="jdbc:postgresql://" + db.container + ":5432/" + target,
               AHC_DB_USER="ahc_tp", AHC_DB_PASSWORD=cfg["password"], AHC_HTTP_HOST="127.0.0.1")
    switches = [flag for key in env if key.startswith("AHC_") for flag in ("-e", key)]
    server = command(DOCKER + ["run", "--pull=never", "-d", "--rm", "--read-only", "--network", network,
                     "--tmpfs", "/tmp:rw,nosuid,nodev,size=128m,uid=10001,gid=10001",
                     "-v", str(art) + ":/assets", *switches, tag], env=env).decode().strip()
    try:
        wait_healthy(server, time.monotonic() + 180)
        probe(server, source, art, data["active"]["release"])
    finally:
        command(DOCKER + ["stop", "-t", "60", server])
    report = {"point": data["at"], "finished": utc(), "seconds": round(time.monotonic() - started),
              "tables": len(V2_TABLES if "circle_arrivals" in tables else TABLES) - 1, "business": "ok", "health": "ok", "assets": "ok"}
    atomic(LAB / "state" / (name + "-" + target + ".json"), report)
    print(json.dumps(report))


def main(args: list[str]) -> None:
    os.umask(0o077)
    if args[:2] == ["restore", "verify"] and len(args) == 4:
        validate_restore(args[2], args[3])
        require(HERE == LAB / "releases" / HERE.name, "Run from the isolated rehearsal release")
        with lock(LAB):
            verify_release(LAB, HERE.name)
            restore(args[2], args[3])
        return
    require(len(args) == 2 and (
        args[0] == "release" and args[1] in {"apply", "rollback", "status"} or
        args[0] == "backup" and args[1] in {"daily", "before-release", "before-switch"}),
        "Expected release apply|rollback|status, backup daily|before-release|before-switch, or restore verify ID TARGET")
    require(HERE == ROOT / "releases" / HERE.name, "Run from an authorized release directory")
    with lock(ROOT):
        for directory in [CONFIG, BACKUPS]:
            checked(directory, directory=True, private=True)
        verify_release(ROOT, HERE.name)
        state = STATE / "versions.json"
        records = read(state) if os.path.lexists(state) else {}
        if args == ["release", "status"]:
            status(records)
        elif args[0] == "backup":
            require(records and records["current"]["commit"] == HERE.name, "Backup must use the active version")
            current = recorded(records["current"], validate_proxy=False)
            require(inspect(current.container("backend"))["Image"] == current.image, "Unexpected active image")
            backup(current, args[1])
        else:
            if (STATE / "phase.json").exists():
                require(read(STATE / "phase.json")["stage"] in {"ready", "recovered"},
                        "Inspect the interrupted deployment before attempting another change")
            apply(args[1], records)


def interrupted(signum: int, frame: object) -> None:
    raise Refused("Interrupted operation")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    try:
        main(sys.argv[1:])
    except Refused as failure:
        sys.exit(str(failure))
    except (Exception, KeyboardInterrupt) as failure:
        sys.exit("Operation failed (" + type(failure).__name__ + "). Inspect the local stage and backup records.")
