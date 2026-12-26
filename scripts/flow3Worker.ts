import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { Connect, Plugin, PreviewServer, ViteDevServer } from 'vite'
import { readLive } from './flow3Live.ts'

const prefix = '/api/v1/flow3/'
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i
const terminal = ['Completed', 'Needs review', 'Cancelled']
type Status = {
  state: 'Closed' | 'Starting' | 'Ready' | 'Processing' | 'Failed'
  campaignId: string
  workerId?: string
  message?: string
}
type Campaign = { id: string, status: string, scenarios: { mapName: string | null }[] }
type Worker = {
  id: string, enabled: boolean, health: string, availableCapacity: number
  maps: string[], configuredMaps?: string[] | null
}
type Session = {
  owner: string
  status: Status
  directory: string
  runs: Set<string>
  stop: (reason?: string) => void
}

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function credentials(req: IncomingMessage) {
  const { host, origin, authorization } = req.headers
  const protocol = 'encrypted' in req.socket ? 'https' : 'http'
  const site = req.headers['sec-fetch-site']
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') ||
    !host || !loopback.test(host) || (site && site !== 'same-origin') ||
    ((origin || req.method === 'POST') && origin !== `${protocol}://${host}`)) {
    fail(403, 'Open the local app on localhost or 127.0.0.1 to control the worker.')
  }
  if (!authorization || !/^Bearer \S+$/i.test(authorization)) fail(401, 'Sign in to use the local worker.')
  return authorization
}

async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'Expected JSON.')
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 1024) fail(413, 'Request too large.')
  }
  try { return JSON.parse(text)?.campaignId }
  catch { fail(400, 'Expected a campaign ID in the request body.') }
}

function localCarla(root: string) {
  if (process.env.CARLA_ROOT) return resolve(process.env.CARLA_ROOT)
  const candidates = [join(homedir(), 'Downloads', 'CARLA_0.9.16')]
  for (let p = root; p !== dirname(p); p = dirname(p)) {
    candidates.push(join(p, 'CARLA', 'CARLA_0.9.16'), join(p, 'CARLA_0.9.16'))
  }
  return candidates.find(p => existsSync(join(p, 'CarlaUE4.exe'))) ?? candidates[0]
}

function launch(root: string, directory: string, target: string, campaignId: string, token: string) {
  const carla = localCarla(root)
  const python = process.env.ASX_PYTHON || [
    join(carla, 'ScenarioRunner', '.venv', 'Scripts', 'python.exe'),
    resolve(root, '../Backend/.venv/Scripts/python.exe'),
  ].find(p => existsSync(p))
  const args = ['-B', '-u', join(root, 'scripts', 'flow3_client.py'), campaignId, directory]
  return spawn(python ?? 'py.exe', python ? args : ['-3.12', ...args], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ASX_API: target, ASX_ACCESS_TOKEN: token, CARLA_ROOT: carla,
      PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
  })
}

function terminate(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  // Stop this launcher's own Python descendants, never other CARLA processes.
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    if (result.status === 0) return
  }
  child.kill()
}

export function createFlow3Bridge(target: string, root: string, start = launch, kill = terminate, output = root) {
  let session: Session | undefined
  let verified: { auth: string, user: string, until: number } | undefined
  async function backend<T>(auth: string, path: string): Promise<T> {
    const response = await fetch(new URL('/api/v1/' + path, target), {
      headers: { Authorization: auth }, redirect: 'error', signal: AbortSignal.timeout(10_000),
    }).catch(() => fail(502, 'Cannot reach the team backend.'))
    if (!response.ok) fail(response.status, `The team backend rejected the request (HTTP ${response.status}).`)
    return response.json() as Promise<T>
  }

  async function authenticate(auth: string, live: boolean) {
    // A live view polls five times per second. Only cache reads for this exact
    // credential, and always revalidate worker controls against the backend.
    if (live && verified?.auth === auth && verified.until > Date.now()) return verified.user
    const user = await backend<{ id: string, role: string, isActive: boolean }>(auth, 'auth/me')
    if (!user?.id || user.isActive !== true || !['TEST_ENGINEER', 'ADMIN'].includes(user.role)) {
      fail(403, 'An active test engineer or administrator account is required.')
    }
    verified = { auth, user: user.id, until: Date.now() + 5000 }
    return user.id
  }

  async function campaign(auth: string, id: string) {
    const item = await backend<Campaign>(auth, 'campaigns/' + id)
    if (item?.id?.toLowerCase() !== id) fail(502, 'The backend returned a different campaign.')
    return item
  }

  function begin(auth: string, owner: string, item: Campaign) {
    const campaignId = item.id.toLowerCase()
    const directory = join(output, 'recordings', 'flow3-' + randomUUID())
    const child = start(root, directory, target, campaignId, auth.slice(7))
    const status: Status = { state: 'Starting', campaignId, message: 'Registering the local CARLA worker.' }
    const runs = new Set<string>()
    let stopped = false
    let failure = 'The worker exited. Check the CARLA installation, Python and backend connection.'
    function stop(reason?: string) {
      if (stopped) return
      stopped = true
      clearInterval(timer)
      status.state = reason ? 'Failed' : 'Closed'
      status.message = reason
      kill(child)
    }
    // A campaign can also be cancelled or finished by another client. Wait
    // for cooldown so the worker completes both telemetry and video uploads.
    async function releaseIfFinished() {
      if (status.state !== 'Ready') return
      try {
        const current = await campaign(auth, campaignId)
        if (status.state === 'Ready' && terminal.includes(current.status)) stop()
      } catch (error) {
        if (status.state === 'Ready' && [401, 403].includes((error as { status: number }).status)) {
          stop('The worker session expired. Sign in and start the worker again.')
        }
      }
    }
    const timer = setInterval(releaseIfFinished, 15_000).unref()
    async function registered(id: string) {
      status.workerId = id
      const workers = await backend<Worker[]>(auth, 'workers')
      if (stopped || runs.size) return
      const worker = workers.find(w => w.id === id)
      if (!worker?.enabled || worker.health !== 'Healthy') return stop('The registered worker is disabled or offline.')
      if (item.status === 'Queued' && worker.availableCapacity === 0) {
        return stop('This worker is already busy. Wait for its current run to finish.')
      }
      const maps = new Set(worker.maps.filter(name => !worker.configuredMaps?.length || worker.configuredMaps.includes(name)))
      const missing = item.scenarios.find(s => s.mapName && !maps.has(s.mapName))
      if (missing) return stop(`The worker needs ${missing.mapName}. Check installed and enabled CARLA maps.`)
      status.state = 'Ready'
      status.message = 'Worker registered. CARLA loads the scenario map when a run is claimed.'
    }
    function line(text: string) {
      if (stopped) return
      const value = text.trim()
      const worker = value.match(/^registered worker: (\S+)$/)?.[1]
      const run = value.match(/^claimed (\S+) /)?.[1]
      if (worker && guid.test(worker)) {
        void registered(worker).catch(() => {
          // An already-running campaign can claim before the worker list returns.
          if (!runs.size) stop('Could not verify the registered worker with the team backend.')
        })
      } else if (run && guid.test(run)) {
        runs.add(run.toLowerCase())
        status.state = 'Starting'
        status.message = 'Run claimed. Checking the scenario map and starting CARLA.'
      } else if (/^status .*Running on /.test(value)) {
        status.state = 'Processing'
        status.message = 'CARLA is running the scenario.'
      } else if (value.startsWith('cooldown ')) {
        status.state = 'Ready'
        status.message = 'Run finished. Waiting for the next run.'
        void releaseIfFinished()
      } else if (/CARLA map directory|No supported CARLA maps|CarlaUE4.exe not found/i.test(value)) {
        failure = 'CARLA maps are unavailable. Check CARLA_ROOT and the CARLA 0.9.16 installation.'
      } else if (/ModuleNotFoundError|ASX_PYTHON|Python was not found/i.test(value)) {
        failure = 'Check ASX_PYTHON and the CARLA 0.9.16 Python dependencies.'
      } else if (/\b40[13]:/.test(value)) {
        failure = 'The worker session expired or was denied access. Sign in and start the worker again.'
      }
    }
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', line)
    child.once('error', () => stop('Cannot launch the CARLA client. Check ASX_PYTHON and the CARLA installation.'))
    child.once('close', () => stop(failure))
    return { status, directory, runs, owner, stop }
  }

  const handle: Connect.NextHandleFunction = async (req, res, next) => {
    if (!req.url?.startsWith(prefix)) return next()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    try {
      const auth = credentials(req)
      const url = new URL(req.url, 'http://localhost')
      const route = url.pathname.slice(prefix.length)
      const live = route.match(/^runs\/([^/]+)\/live$/)
      const post = route === 'worker/start' || route === 'worker/stop'
      if (!live && !post && route !== 'worker') fail(404, 'Unknown worker endpoint.')
      if (req.method !== (post ? 'POST' : 'GET')) fail(405, 'Unsupported method.')
      const id = live ? live[1] : post ? await body(req) : url.searchParams.get('campaignId')
      if (typeof id !== 'string' || !guid.test(id)) fail(400, 'A valid ID is required.')
      const key = id.toLowerCase()
      const owner = await authenticate(auth, !!live)
      if (live) {
        const after = Number(url.searchParams.get('after') ?? '0')
        if (!Number.isSafeInteger(after) || after < 0) fail(400, 'Invalid telemetry cursor.')
        const data = session?.owner === owner && session.runs.has(key)
          ? await readLive(session.directory, key, after) : { records: [], next: 0 }
        res.end(JSON.stringify(data))
        return
      }
      const item = post ? await campaign(auth, key) : undefined
      const active = session && !['Closed', 'Failed'].includes(session.status.state)
      const matches = session?.owner === owner && session.status.campaignId === key
      if (active && !matches) fail(409, 'This local worker is already assigned to another campaign or account.')
      if (item && route === 'worker/start' && !active) {
        if (!['Queued', 'Running'].includes(item.status)) fail(409, 'Choose a queued or running campaign.')
        session = begin(auth, owner, item)
      }
      if (item && route === 'worker/stop' && session && matches && active) {
        if (session.status.state !== 'Ready' || item.status === 'Running') {
          fail(409, 'Wait for the worker to become idle. Cancel an active campaign first.')
        }
        session.stop()
      }
      const status = session?.owner === owner && session.status.campaignId === key
        ? session.status : { state: 'Closed', campaignId: key }
      res.end(JSON.stringify(status))
    } catch (error) {
      const { status, message } = error as { status?: number, message: string }
      res.statusCode = status ?? 500
      res.end(JSON.stringify({ state: 'Failed', message: status ? message : 'Could not read the local worker or its recording.' }))
    }
  }
  return { handle, close: () => session?.stop() }
}

export function flow3Worker(target: string): Plugin {
  function install(server: ViteDevServer | PreviewServer) {
    const bridge = createFlow3Bridge(target, server.config.root, launch, terminate, join(tmpdir(), 'AutoScenarioX'))
    server.middlewares.use(bridge.handle)
    process.once('exit', bridge.close)
    server.httpServer?.once('close', () => {
      process.off('exit', bridge.close)
      bridge.close()
    })
  }
  return { name: 'flow3-local-worker', configureServer: install, configurePreviewServer: install }
}
