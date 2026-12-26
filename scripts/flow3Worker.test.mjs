// Run with node --test scripts/flow3Worker.test.mjs (Node 24).
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createFlow3Bridge } from './flow3Worker.ts'

const campaignId = '355a956e-634c-48a6-b998-2bb55c4b1f00'
const workerId = 'a2ca3d15-4a7d-489b-a2e8-bb963c04c072'
const runId = 'ccbeebc1-ee92-42a7-a726-8133cb19e6de'
const check = `worker?campaignId=${campaignId}`
const live = `runs/${runId}/live?after=`

async function server(t, handler) {
  const http = createServer(handler).listen(0, '127.0.0.1')
  await once(http, 'listening')
  t.after(() => http.close())
  return 'http://127.0.0.1:' + http.address().port
}

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'flow3-test-'))
  const campaign = { id: campaignId, status: 'Queued', scenarios: [{ mapName: 'Town01_Opt' }] }
  const worker = { id: workerId, health: 'Healthy', enabled: true, availableCapacity: 1, maps: ['Town01_Opt'] }
  const target = await server(t, (req, res) => {
    const token = req.headers.authorization?.split(' ')[1]
    const role = token === 'reviewer' ? 'TEST_REVIEWER' : token === 'other' ? 'ADMIN' : 'TEST_ENGINEER'
    const user = { id: token, role, isActive: token !== 'disabled' }
    const data = {
      '/api/v1/auth/me': user, '/api/v1/workers': [worker], ['/api/v1/campaigns/' + campaignId]: campaign,
    }[req.url]
    res.writeHead(!data ? 404 : token === 'expired' ? 401 : 200).end(JSON.stringify(data))
  })
  const children = []
  const bridge = createFlow3Bridge(target, root, (cwd, directory, api, id, token) => {
    assert.deepEqual([cwd, api, id, token], [root, target, campaignId, 'engineer'])
    const child = Object.assign(new EventEmitter(), { directory, stdout: new PassThrough(), stderr: new PassThrough() })
    children.push(child)
    return child
  }, child => { child.killed = true })
  const origin = await server(t, (req, res) => bridge.handle(req, res, () => res.writeHead(404).end()))
  t.after(async () => {
    bridge.close()
    await rm(root, { recursive: true, force: true })
  })

  async function request(path, headers = {}, id = campaignId) {
    const post = /^worker\//.test(path)
    const res = await fetch(origin + '/api/v1/flow3/' + path, {
      headers: { authorization: 'Bearer engineer', origin, 'content-type': 'application/json', ...headers },
      method: post ? 'POST' : 'GET', body: post ? JSON.stringify({ campaignId: id }) : undefined,
    })
    return { code: res.status, ...await res.json() }
  }
  async function expectState(state) {
    for (let i = 0; i < 30; i++) {
      const status = await request(check)
      if (status.state === state) return status
      await delay(10)
    }
    assert.fail(JSON.stringify(await request(check)))
  }
  return { request, children, campaign, worker, expectState }
}

test('requires local origin, a verified active role and a real campaign', async t => {
  const { request, children, campaign } = await setup(t)
  for (const [headers, code] of [
    [{ origin: 'https://foreign.example' }, 403], [{ authorization: '' }, 401],
    [{ authorization: 'Bearer expired' }, 401], [{ authorization: 'Bearer disabled' }, 403],
    [{ authorization: 'Bearer reviewer', 'X-Asx-Dev-Role': 'ADMIN' }, 403],
  ]) assert.equal((await request('worker/start', headers)).code, code)
  assert.equal((await request('worker/start', {}, '--simulate')).code, 400)
  assert.equal((await request('worker/start', {}, runId)).code, 404)
  campaign.status = 'Draft'
  assert.equal((await request('worker/start')).code, 409)
  assert.equal(children.length, 0)
})

test('only one launch, exact map readiness, manual idle stop and restart', async t => {
  const { request, children, expectState, worker } = await setup(t)
  await Promise.all([request('worker/start'), request('worker/start')])
  assert.equal(children.length, 1)
  await expectState('Starting')
  assert.equal((await request(check, { authorization: 'Bearer other' })).code, 409)
  worker.maps = ['Town01']
  children[0].stdout.write('  registered worker: ' + workerId + '\n')
  assert.match((await expectState('Failed')).message, /Town01_Opt/)
  assert.equal(children[0].killed, true)
  worker.maps.push('Town01_Opt')
  await request('worker/start')
  children[1].stdout.write('  registered worker: ' + workerId + '\n')
  assert.equal((await expectState('Ready')).workerId, workerId)
  assert.equal((await request('worker/stop')).state, 'Closed')
  assert.equal(children[1].killed, true)
})

test('streams only claimed, matching JSONL and waits for cooldown before cleanup', async t => {
  const { request, children, campaign, expectState } = await setup(t)
  await request('worker/start')
  const [child] = children
  child.stdout.write('  registered worker: ' + workerId + '\n')
  await expectState('Ready')
  campaign.status = 'Running'
  await mkdir(child.directory, { recursive: true })
  const file = join(child.directory, 'SC01_v1_normal_ccbeebc1.jsonl')
  const header = { kind: 'header', run_id: runId, format: 'asx.telemetry/1' }
  const line = record => JSON.stringify(record) + '\n'
  await writeFile(file, line(header))
  assert.deepEqual((await request(live + '0')).records, [])
  child.stdout.write('claimed ' + runId + '  version=abc\n')
  await expectState('Starting')
  await writeFile(file, line({ ...header, run_id: runId.slice(0, -1) + '0' }))
  assert.deepEqual((await request(live + '0')).records, [])
  child.stdout.write('  status → Running on Town01_Opt\n')
  await expectState('Processing')
  assert.equal((await request('worker/stop')).code, 409)
  assert.equal((await request(live + '-1')).code, 400)
  const tick = { kind: 'tick', t: 0 }
  const event = { kind: 'event', name: 'xe đạp' }
  const end = { kind: 'end', t: 1 }
  const first = line(header) + line(tick)
  const bytes = Buffer.from(line(event) + line(end))
  const split = bytes.indexOf('đ') + 1
  await writeFile(file, Buffer.concat([Buffer.from(first), bytes.subarray(0, split)]))
  const page = await request(live + '0')
  assert.deepEqual(page.records, [header, tick])
  assert.equal(page.next, Buffer.byteLength(first))
  assert.deepEqual((await request(live + page.next)).records, [])
  assert.deepEqual((await request(live + '0', { authorization: 'Bearer other' })).records, [])
  await appendFile(file, bytes.subarray(split))
  campaign.status = 'Completed'
  child.stdout.write('  verdict=PASS\n')
  assert.equal((await request('worker/stop')).code, 409)
  child.stdout.write('  cooldown 15.0s before next run...\n')
  await expectState('Closed')
  assert.equal(child.killed, true)
  const tail = await request(live + page.next)
  assert.deepEqual(tail.records, [event, end])
  assert.equal(tail.next, page.next + bytes.length)
})

test('worker exit reports expired credentials without disclosing its stderr', async t => {
  const { request, children, expectState } = await setup(t)
  await request('worker/start')
  const [child] = children
  child.stderr.write('WorkerHttpError: POST /api/v1/runs/claim → 401: private backend details\n')
  child.emit('close', 1)
  const status = await expectState('Failed')
  assert.match(status.message, /session expired/)
  assert.doesNotMatch(status.message, /private/)
})
