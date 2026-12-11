/**
 * Web Bluetooth link to a thermal label printer. Ported from deeraindonesia
 * (packages/shared/lib/blePrinter.js), which prints on the same printers.
 *
 * Works in Chrome/Edge on Android, Windows, macOS and ChromeOS over HTTPS. Not in iOS browsers.
 */

interface BleCharacteristic {
  properties?: { write?: boolean; writeWithoutResponse?: boolean }
  writeValueWithResponse?: (data: Uint8Array) => Promise<void>
  writeValueWithoutResponse?: (data: Uint8Array) => Promise<void>
  writeValue?: (data: Uint8Array) => Promise<void>
}

interface BleServer {
  connected: boolean
  device: BleDevice
  getPrimaryService: (
    uuid: string,
  ) => Promise<{ getCharacteristics: () => Promise<BleCharacteristic[]> }>
  disconnect: () => void
}

interface BleDevice {
  id: string
  gatt?: { connected: boolean; connect: () => Promise<BleServer>; disconnect: () => void }
}

interface BleNavigator {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices: boolean
      optionalServices: string[]
    }) => Promise<BleDevice>
    getDevices?: () => Promise<BleDevice[]>
  }
}

/**
 * Serial-over-BLE services cheap thermal printers use: FF00 (most label printers), FFE0 (HM-10
 * modules) and the ISSC/Microchip transparent UART (e.g. CASHCOW CT-321B). The writable
 * characteristic is found inside, not hard-coded.
 */
const CANDIDATE_SERVICES = [
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
]

const SAVED_PRINTER_KEY = 'doubleco.label-printer-id'
const IDLE_DISCONNECT_MS = 60_000
const CHUNK_BYTES = 180

let connection: { server: BleServer; characteristic: BleCharacteristic } | null = null
let idleTimer: ReturnType<typeof setTimeout> | undefined

function bluetooth() {
  return (navigator as unknown as BleNavigator).bluetooth
}

export function isBluetoothAvailable(): boolean {
  return typeof navigator !== 'undefined' && bluetooth() !== undefined
}

export function disconnectPrinter() {
  clearTimeout(idleTimer)
  try {
    connection?.server.device.gatt?.disconnect()
  } catch {
    // Already gone.
  }
  connection = null
}

/** Keeps the link for a minute so the next print starts at once. */
export function scheduleIdleDisconnect() {
  clearTimeout(idleTimer)
  idleTimer = setTimeout(disconnectPrinter, IDLE_DISCONNECT_MS)
}

async function openCharacteristic(server: BleServer): Promise<BleCharacteristic> {
  for (const uuid of CANDIDATE_SERVICES) {
    let service: Awaited<ReturnType<BleServer['getPrimaryService']>>
    try {
      service = await server.getPrimaryService(uuid)
    } catch {
      continue
    }
    const writable = (await service.getCharacteristics()).find(
      (characteristic) =>
        characteristic.properties?.write || characteristic.properties?.writeWithoutResponse,
    )
    if (writable) return writable
  }
  throw new Error(
    'Printer ini tidak punya layanan Bluetooth yang dikenali (dicoba FF00, FFE0 dan ISSC UART).',
  )
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ])
}

function readSavedId(): string | null {
  try {
    return localStorage.getItem(SAVED_PRINTER_KEY)
  } catch {
    return null
  }
}

/** Reuses the open link, then the printer picked before (no dialog), then asks for one. */
async function connect() {
  clearTimeout(idleTimer)
  if (connection?.server.device.gatt?.connected) return connection
  connection = null
  const ble = bluetooth()
  if (!ble) {
    throw new Error(
      'Bluetooth tidak tersedia di browser ini. Pakai Chrome atau Edge di HP Android atau PC.',
    )
  }

  const savedId = readSavedId()
  if (savedId && ble.getDevices) {
    try {
      const known = (await ble.getDevices()).find((device) => device.id === savedId)
      if (known?.gatt) {
        const server = await withTimeout(known.gatt.connect(), 8000)
        connection = { server, characteristic: await openCharacteristic(server) }
        return connection
      }
    } catch {
      // Fall back to picking the printer again.
    }
  }

  let device: BleDevice
  try {
    device = await ble.requestDevice({
      acceptAllDevices: true,
      optionalServices: CANDIDATE_SERVICES,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') {
      throw new PrintCancelledError()
    }
    throw error
  }
  if (!device.gatt) throw new Error('Printer tidak bisa disambungkan.')
  const server = await device.gatt.connect()
  const characteristic = await openCharacteristic(server)
  try {
    localStorage.setItem(SAVED_PRINTER_KEY, device.id)
  } catch {
    // Not remembered; the printer is picked again next time.
  }
  connection = { server, characteristic }
  return connection
}

/** The printer dialog was closed without choosing one: not an error to show. */
export class PrintCancelledError extends Error {
  constructor() {
    super('Dibatalkan.')
    this.name = 'PrintCancelledError'
  }
}

/**
 * Sends the bytes in 180-byte packets, without waiting for each acknowledgement where the printer
 * allows it; a refused packet halves the size and tries again.
 */
async function write(
  characteristic: BleCharacteristic,
  data: Uint8Array,
  onProgress?: (fraction: number) => void,
) {
  const canSkipResponse = Boolean(
    characteristic.properties?.writeWithoutResponse && characteristic.writeValueWithoutResponse,
  )
  const send = (chunk: Uint8Array) => {
    if (canSkipResponse && characteristic.writeValueWithoutResponse) {
      return characteristic.writeValueWithoutResponse(chunk)
    }
    if (characteristic.writeValueWithResponse) return characteristic.writeValueWithResponse(chunk)
    if (characteristic.writeValue) return characteristic.writeValue(chunk)
    throw new Error('Printer tidak menerima data.')
  }

  let size = CHUNK_BYTES
  let offset = 0
  while (offset < data.length) {
    const chunk = data.slice(offset, offset + size)
    try {
      await send(chunk)
    } catch (error) {
      if (size <= 20) throw error
      size = Math.max(20, Math.floor(size / 2))
      continue
    }
    offset += chunk.length
    onProgress?.(Math.min(offset / data.length, 1))
  }
}

/**
 * Connects (or reuses the link) and sends one print job. ESC/POS combo printers sometimes go
 * quiet on a second job over the same link, so they are disconnected after every print.
 */
export async function sendToPrinter(
  bytes: Uint8Array,
  {
    reconnectEachTime = false,
    onProgress,
  }: { reconnectEachTime?: boolean; onProgress?: (fraction: number) => void } = {},
) {
  try {
    const { characteristic } = await connect()
    await write(characteristic, bytes, onProgress)
    if (reconnectEachTime) disconnectPrinter()
    else scheduleIdleDisconnect()
  } catch (error) {
    disconnectPrinter()
    throw error
  }
}
