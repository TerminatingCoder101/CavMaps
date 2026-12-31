import { createReadiness, type Connection } from '../src/lib/readiness';
import { apiRequest, API_URL, backend } from '../src/lib/api';

jest.unmock('../src/lib/api');
jest.mock('expo-device', () => ({isDevice:true}));
jest.mock('expo-constants', () => ({expoConfig:{extra:{apiUrl:'https://api.example.invalid'}}}));

const original = globalThis.fetch;
const request = jest.fn();
const healthy = {ok:true, status:200, json:async()=>({ok:true,dataReady:true})};
const waitUntilAborted = (_url:string, init:RequestInit) => new Promise((_,reject)=>{
  init.signal!.addEventListener('abort',()=>reject(new Error('aborted')));
});
beforeEach(()=>{
  jest.useFakeTimers();
  globalThis.fetch=request.mockReset().mockResolvedValue(healthy);
});
afterEach(()=>{
  globalThis.fetch=original;
  jest.useRealTimers();
});

test('a cold start shares one wake, backs off, and waits for campus data',async()=>{
  const gate=createReadiness('https://api.example.invalid');
  const states:Connection[]=[];
  gate.subscribe(state=>states.push(state));
  request.mockImplementationOnce(waitUntilAborted)
    .mockResolvedValueOnce({ok:false,status:503})
    .mockResolvedValueOnce({...healthy,json:async()=>({ok:true,dataReady:false})});
  const waiting=Promise.all([gate.foreground(),gate.ensure(),gate.ensure()]);
  expect(request).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(5000);
  expect(states).toContain('slow');
  await jest.advanceTimersByTimeAsync(27000);
  await waiting;
  expect(request).toHaveBeenCalledTimes(4);
  expect(states.at(-1)).toBe('ready');
  await jest.advanceTimersByTimeAsync(900000);
  expect(request).toHaveBeenCalledTimes(4);
});

test('offline failures stop at two minutes, then manual retry recovers',async()=>{
  const gate=createReadiness('test');
  const states:Connection[]=[];
  gate.subscribe(state=>states.push(state));
  request.mockRejectedValue(new TypeError('Network request failed'));
  const failure=expect(gate.foreground()).rejects.toThrow("Can't reach");
  await jest.advanceTimersByTimeAsync(119999);
  expect(states.at(-1)).toBe('network');
  await jest.advanceTimersByTimeAsync(1);
  await failure;
  expect(states.at(-1)).toBe('failed');
  const calls=request.mock.calls.length;
  expect(calls).toBeLessThan(17);
  await expect(gate.ensure()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(calls);
  request.mockResolvedValue(healthy);
  await gate.retry();
  expect(states.at(-1)).toBe('ready');
});

test('background cancels readiness and only prolonged inactivity invalidates a warm session',async()=>{
  const gate=createReadiness('test');
  request.mockImplementationOnce(waitUntilAborted);
  const cancelled=expect(gate.foreground()).rejects.toThrow();
  gate.background();
  await cancelled;
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await jest.advanceTimersByTimeAsync(120000);
  expect(request).toHaveBeenCalledTimes(1);
  await gate.foreground();
  gate.background();
  await jest.advanceTimersByTimeAsync(30000);
  await gate.foreground();
  expect(request).toHaveBeenCalledTimes(2);
  gate.background();
  await jest.advanceTimersByTimeAsync(900000);
  await Promise.all([gate.foreground(),gate.ensure()]);
  expect(request).toHaveBeenCalledTimes(3);
});

test('cancel during backoff stops all probes, permanent server rejection allows manual retry',async()=>{
  const gate=createReadiness('test');
  request.mockResolvedValueOnce({ok:false,status:502}).mockResolvedValueOnce({ok:false,status:426});
  const failure=expect(gate.foreground()).rejects.toThrow();
  await jest.advanceTimersByTimeAsync(500);
  gate.cancel();
  await failure;
  await jest.advanceTimersByTimeAsync(120000);
  expect(request).toHaveBeenCalledTimes(1);
  await expect(gate.retry()).rejects.toThrow();
  await gate.retry();
  expect(request).toHaveBeenCalledTimes(3);
});

test('cancelled requests leave the shared wake, reminder writes are never replayed, timeouts start after wake',async()=>{
  const controller=new AbortController();
  request.mockImplementationOnce(waitUntilAborted).mockResolvedValueOnce(healthy)
    .mockRejectedValueOnce(new TypeError('lost response'));
  const cancelled=expect(apiRequest('/v1/search?q=Rice',{signal:controller.signal})).rejects.toThrow();
  const reminder=expect(apiRequest('/v1/transit/reminders',{method:'POST'})).rejects.toThrow();
  controller.abort();
  await cancelled;
  expect(request.mock.calls[0][1].signal.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(26000);
  await reminder;
  expect(request.mock.calls.map(([url])=>url)).toEqual([API_URL+'/health',API_URL+'/health',API_URL+'/v1/transit/reminders']);
  request.mockImplementation(waitUntilAborted);
  const normal=expect(apiRequest('/v1/closures')).rejects.toThrow();
  const route=expect(apiRequest('/v1/route',{method:'POST'})).rejects.toThrow();
  await jest.advanceTimersByTimeAsync(15000);
  await normal;
  expect(request.mock.calls[4][1].signal.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(15000);
  await route;
  expect(request).toHaveBeenCalledTimes(5);
  backend.background();
});
