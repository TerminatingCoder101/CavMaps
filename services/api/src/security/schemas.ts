export const idSchema = { type: 'string', minLength: 1, maxLength: 160, pattern: '^[A-Za-z0-9_./:-]+$' };
export const idParams = { type: 'object', required: ['id'], additionalProperties: false, properties: { id: idSchema } };
const point = {
  type: 'object', required: ['type','coordinates'], additionalProperties: false,
  properties: { type: { const: 'Point' }, coordinates: {
    type: 'array', minItems: 2, maxItems: 2,
    items: [{ type: 'number', minimum: -180, maximum: 180 }, { type: 'number', minimum: -90, maximum: 90 }],
  } },
};
const reference = { anyOf: [point, { type: 'object', required: ['locationId'], additionalProperties: false, properties: { locationId: idSchema } }] };
export const routeBody = {
  type: 'object', required: ['origin','destination','mode'], additionalProperties: false,
  properties: {
    origin: reference, destination: reference,
    mode: { enum: ['walk','bike','drive','transit'] },
    alternatives: { type: 'boolean' },
    accessibility: { type: 'object', additionalProperties: false, properties: { avoidStairs: {type:'boolean'}, wheelchair:{type:'boolean'} } },
  },
};
export const pageQuery = { type:'object',additionalProperties:false,properties:{
  limit:{type:'string',pattern:'^(?:[1-9][0-9]{0,2}|1000)$'},
  offset:{type:'string',pattern:'^(?:0|[1-9][0-9]{0,4})$'},
} };
export const limits = { search: {max:60,timeWindow:'1 minute'}, route:{max:20,timeWindow:'1 minute'}, image:{max:10,timeWindow:'1 minute'} };
