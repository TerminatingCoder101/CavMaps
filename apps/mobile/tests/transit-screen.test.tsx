import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import HomeScreen from '../app/index';
import { useTransit } from '../src/hooks/useTransit';
import { apiPost } from '../src/lib/api';
import { rice, rotunda, route } from './fixtures';
import type { TransitCatalog } from '../src/lib/transit';

jest.mock('../src/hooks/useCampusData', () => ({ useCampusData: () => ({ buildings: require('./fixtures').buildings, offline:false,checkedAt:null,closures:{closures:[],stale:false,configured:true},refresh:jest.fn() }) }));
jest.mock('../src/hooks/useTransit', () => ({ useTransit: jest.fn() }));
const now=Date.parse('2026-10-02T16:00:00Z');
const catalog:TransitCatalog={version:1,source:'UVA TransLoc GTFS',timezone:'America/New_York',fetchedAt:new Date(now).toISOString(),
  routes:[{id:'gold',gtfsRouteId:'TL-67',providerId:67,shortName:'Gold',longName:'Gold Line',description:'Daytime',color:'#FFDD00',textColor:'#000000',type:3,active:true,stopIds:['a','b']}],
  stops:[{id:'a',gtfsStopId:'TL-1',providerId:1,name:'First Stop',position:rice.position,wheelchairBoarding:0,routeIds:['gold']},{id:'b',gtfsStopId:'TL-2',providerId:2,name:'Last Stop',position:rotunda.position,wheelchairBoarding:0,routeIds:['gold']}],
  shapes:[{id:'shape',routeId:'gold',coordinates:[rice.position.coordinates,rotunda.position.coordinates]}]};
function snapshot() { return { catalog,loading:false,offline:false,refresh:jest.fn(),now,
  live:{status:'live' as const,checkedAt:new Date(now).toISOString(),routesCheckedAt:new Date(now).toISOString(),vehicles:[{id:'1',name:'Bus 1',routeId:'gold',latitude:38.031,longitude:-78.511,heading:0,updatedAt:new Date(now).toISOString(),delayed:false}],routes:[{routeId:'gold',running:true,description:'Daytime'}]},
  arrivals:{status:'live' as const,checkedAt:new Date(now).toISOString(),arrivals:[{routeId:'gold',stopId:'a',vehicleId:'1',arrivesAt:new Date(now+120000).toISOString(),arriving:false}]},
}; }
beforeEach(()=>{
  jest.clearAllMocks(); jest.mocked(useTransit).mockReturnValue(snapshot());
  jest.mocked(apiPost).mockResolvedValue({routes:[route]});
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({status:'granted'} as never);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue({coords:{latitude:38.031,longitude:-78.511}} as never);
});
const press=(name:string)=>fireEvent.press(screen.getByRole('button',{name}));

async function openReminders() {
  const data = snapshot();
  data.arrivals.arrivals[0]!.arrivesAt = new Date(now + 600000).toISOString();
  jest.mocked(useTransit).mockReturnValue(data);
  await render(<HomeScreen />);
  await press('Open UTS buses');
  await press('Show Gold Line, Daytime');
  await press('Arrivals at First Stop');
  await press('Remind me about Gold Line bus 1');
  return data;
}

afterEach(() => jest.restoreAllMocks());

test('a five-minute reminder for a bus ten minutes away survives ETA changes and can be canceled', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  const data = await openReminders();
  expect(screen.getByRole('button', { name: '10 minutes before arrival' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '15 minutes before arrival' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '2 minutes before arrival' })).toBeEnabled();
  const id = 'uts:a:gold:1:' + (now + 600000);
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockResolvedValueOnce([
    { identifier: id, content: { data: { channelId: 'bus-arrivals', route: 'Gold Line', stop: 'First Stop', vehicle: '1', at: now + 300000, minutes: 5, stopId: 'a', routeId: 'gold' } } } as never,
  ]);
  await press('5 minutes before arrival');
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({
    identifier: id, trigger: expect.objectContaining({ type: 'date', date: new Date(now + 300000) }),
  }));
  data.arrivals.arrivals[0]!.arrivesAt = new Date(now + 660000).toISOString();
  data.arrivals.checkedAt = new Date(now + 15000).toISOString();
  jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockResolvedValueOnce([
    { identifier: id, content: { data: { channelId: 'bus-arrivals', route: 'Gold Line', stop: 'First Stop', vehicle: '1', at: now + 360000, minutes: 5, stopId: 'a', routeId: 'gold' } } } as never,
  ]);
  await screen.rerender(<HomeScreen />);
  await waitFor(() => expect(Notifications.scheduleNotificationAsync).toHaveBeenLastCalledWith(expect.objectContaining({
    identifier: id, trigger: expect.objectContaining({ date: new Date(now + 360000) }),
  })));
  expect(screen.queryByText('Remind me')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /Cancel reminder for Gold Line/ }));
  expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(id);
});

test('denied permission does not schedule a reminder', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(now);
  await openReminders();
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({ granted: false, canAskAgain: false } as never);
  await press('2 minutes before arrival');
  expect(await screen.findByText(/Enable notifications/)).toBeTruthy();
  expect(Notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
});

test('UTS browse opens a route, displays stop arrivals, and requests walking directions',async()=>{
  await render(<HomeScreen />);await press('Open UTS buses');
  expect(useTransit).toHaveBeenLastCalledWith(true,null);
  expect(screen.getByText('1 bus reporting · updates every 15 sec')).toBeTruthy();
  await press('Show Gold Line, Daytime');
  expect(screen.getByText('Stops · tap for arrivals')).toBeTruthy();
  await press('Arrivals at First Stop');
  expect(useTransit).toHaveBeenLastCalledWith(true,'a');
  expect(screen.getByText('2 min')).toBeTruthy();
  await press('Walk to First Stop');
  await waitFor(()=>expect(apiPost).toHaveBeenCalledWith('/v1/route',expect.objectContaining({mode:'walk',destination:rice.position}),expect.any(AbortSignal)));
});

test('UTS directions submit a transit request and show estimated itinerary instead of driving navigation',async()=>{
  const transitRoute={...route,steps:[{...route.steps[0],transit:{routeId:'gold',routeName:'Gold Line',fromStop:'a',toStop:'b',stops:1}}],mode:'transit',label:'Gold Line',transfers:0,transitSummary:{estimated:true,departureAt:new Date(now).toISOString(),arrivalAt:new Date(now+600000).toISOString(),feedCheckedAt:catalog.fetchedAt,warning:'Schedule estimate, check live stop arrivals.'}};
  jest.mocked(apiPost).mockResolvedValue({routes:[transitRoute]});
  await render(<HomeScreen />);await press('Select Rice Hall');await press('Start here');await press('Select The Rotunda');await press('UTS');await press('Get directions');
  expect(apiPost).toHaveBeenCalledWith('/v1/route',expect.objectContaining({mode:'transit',origin:rice.position,destination:rotunda.position}),expect.any(AbortSignal));
  expect(screen.getByText('Schedule estimate, check live stop arrivals.')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Start navigation'})).toBeNull();
  await press('Go on Gold Line');
  expect(useTransit).toHaveBeenLastCalledWith(true,'a');
  expect(screen.getByText('2 min')).toBeTruthy();
  await press('Close UTS');
  expect(screen.getByText('Schedule estimate, check live stop arrivals.')).toBeTruthy();
});

test('bus direction arrows stay aligned with geographic headings when the map rotates', async () => {
  const data = snapshot(); data.live.vehicles[0]!.heading = 270;
  jest.mocked(useTransit).mockReturnValue(data);
  await render(<HomeScreen />); await press('Open UTS buses');
  const camera = jest.requireMock('react-native-maps').mockCamera;
  camera.getCamera.mockResolvedValueOnce({ heading: 90, pitch: 0 });
  await fireEvent(screen.getByTestId('native-map'), 'regionChange');
  expect(screen.getByTestId('bus-heading-Bus 1').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ transform: [{ rotate: '180deg' }] })]));
});

test('stale arrivals and offline maps are clearly labeled',async()=>{
  const data=snapshot();
  jest.mocked(useTransit).mockReturnValue({...data,offline:true,live:{...data.live,status:'stale'},arrivals:{...data.arrivals,status:'stale'}});
  await render(<HomeScreen />);await press('Open UTS buses');await press('Show Gold Line, Daytime');await press('Arrivals at First Stop');
  expect(screen.getByText('Offline · saved route map')).toBeTruthy();
  expect(screen.getByText('Last known predictions · refresh before relying on these times.')).toBeTruthy();
  await press('Close UTS');expect(useTransit).toHaveBeenLastCalledWith(false,null);
});
