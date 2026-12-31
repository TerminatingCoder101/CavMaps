import { apiPost } from '../src/lib/api';

jest.unmock('../src/lib/api');
jest.mock('expo-device', () => ({isDevice:true}));
jest.mock('expo-constants', () => ({expoConfig:{extra:{apiUrl:'https://api.example.invalid'}}}));

test('transit errors use local messages and safely handle older responses', async()=>{
  const original=globalThis.fetch;
  try {
    const request=jest.fn().mockResolvedValueOnce({ok:true,status:200,json:async()=>({ok:true,dataReady:true})});
    globalThis.fetch=request;
    for (const [code,expected] of [
      ['UTS_NO_DEPARTURES','No UTS departures'],['UTS_OUTSIDE_HOURS','outside today'],
      ['UTS_CLOSURE','current closure'],['UTS_SCHEDULE_UNAVAILABLE','missing or outdated'],
      ['UTS_NO_CONNECTION','connects these locations'],['UTS_LIVE_UNAVAILABLE','Live UTS updates'],
      ['constructor','No UTS trip was found'],[undefined,'No UTS trip was found'],
    ] as const) {
      request.mockResolvedValueOnce({ok:false,status:404,json:async()=>({code,error:'untrusted'})});
      await expect(apiPost('/v1/route',{mode:'transit'})).rejects.toThrow(expected);
    }
  } finally {globalThis.fetch=original;}
});
