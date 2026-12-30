import { isTransitCatalog,isTransitLive,isTransitArrivals } from '../src/lib/transit';
test('malformed transit payloads cannot enter the public offline cache or map',()=>{
  expect(isTransitCatalog({version:1,routes:[],stops:[],shapes:[]})).toBe(false);
  expect(isTransitLive({status:'live',checkedAt:new Date().toISOString(),routes:[],vehicles:[{id:'x',name:'x',routeId:'gold',latitude:0,longitude:0,heading:0,updatedAt:new Date().toISOString()}]})).toBe(false);
  expect(isTransitArrivals({status:'live',checkedAt:null,arrivals:[{routeId:'gold',stopId:'a',vehicleId:'x',arrivesAt:'bad',arriving:false}]})).toBe(false);
});
