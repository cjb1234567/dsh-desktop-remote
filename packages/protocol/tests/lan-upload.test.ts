import { expect, it } from 'vitest'
import { createRpcRequest, decodeLanRequest, encodeLanUpload, encodeMessage, LAN_UPLOAD_MAX_CHUNK, SecureMessageCodec } from '../src/index.js'

it('round-trips only bounded LAN upload chunks with correlation and preserves JSON compatibility', () => {
  const params = { uploadId: 'd79c061e-6926-4a26-b8f8-4534bbbab2a1', sessionId: 'session-测试', offset: 123 }
  const req = createRpcRequest('workspace.upload.chunk', params)
  const json = createRpcRequest('workspace.upload.chunk', { ...params, data: 'AP8=' })
  expect(decodeLanRequest(encodeMessage(json))).toEqual(json)
  const bytes = new Uint8Array(LAN_UPLOAD_MAX_CHUNK).fill(255)
  bytes[0] = 0
  const wire = encodeLanUpload(req, bytes)
  const codec = new SecureMessageCodec()
  const combined = codec.encode(wire).map(frame => codec.decode(frame)).filter(Boolean)
  expect(combined).toHaveLength(1)
  const decoded = decodeLanRequest(combined[0]!)
  const { data, ...scope } = (decoded.payload as { params: typeof params & { data: Uint8Array } }).params
  expect(Buffer.from(data).equals(bytes)).toBe(true)
  expect({ ...decoded, payload: { ...decoded.payload as object, params: scope } }).toEqual(req)
  expect(() => encodeLanUpload(req, new Uint8Array(0))).toThrow()
  expect(() => encodeLanUpload(req, new Uint8Array(bytes.length + 1))).toThrow()
  expect(() => encodeLanUpload(createRpcRequest('workspace.upload.commit', params), bytes)).toThrow()
  expect(() => encodeLanUpload(createRpcRequest('workspace.upload.chunk', { ...params, path: '/outside' }), bytes)).toThrow()
  new DataView(wire.buffer).setUint32(4, 4097)
  expect(() => decodeLanRequest(wire)).toThrow()
})
