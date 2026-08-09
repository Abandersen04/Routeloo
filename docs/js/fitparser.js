// Minimal vanilla-JS FIT binary parser — extracts just what the map needs:
// record positions/altitude/timestamps and session sport/distance/duration.
// No external dependencies, so it works as a plain <script> with no bundler.

const FIT_EPOCH_OFFSET = 631065600; // seconds between Unix epoch and FIT epoch (1989-12-31 UTC)

const FIT_BASE_TYPES = {
  0x00: { size: 1, read: (v, o) => v.getUint8(o), invalid: 0xFF },
  0x01: { size: 1, read: (v, o) => v.getInt8(o), invalid: 0x7F },
  0x02: { size: 1, read: (v, o) => v.getUint8(o), invalid: 0xFF },
  0x07: { size: 1, read: (v, o) => v.getUint8(o), invalid: 0x00, isString: true },
  0x83: { size: 2, read: (v, o, le) => v.getInt16(o, le), invalid: 0x7FFF },
  0x84: { size: 2, read: (v, o, le) => v.getUint16(o, le), invalid: 0xFFFF },
  0x85: { size: 4, read: (v, o, le) => v.getInt32(o, le), invalid: 0x7FFFFFFF },
  0x86: { size: 4, read: (v, o, le) => v.getUint32(o, le), invalid: 0xFFFFFFFF },
  0x0A: { size: 1, read: (v, o) => v.getUint8(o), invalid: 0x00 },
  0x0B: { size: 2, read: (v, o, le) => v.getUint16(o, le), invalid: 0xFFFF },
  0x0C: { size: 4, read: (v, o, le) => v.getUint32(o, le), invalid: 0xFFFFFFFF },
  0x0D: { size: 1, read: (v, o) => v.getUint8(o), invalid: 0xFF },
  0x88: { size: 4, read: (v, o, le) => v.getFloat32(o, le), invalid: undefined },
  0x89: { size: 8, read: (v, o, le) => v.getFloat64(o, le), invalid: undefined },
  0x8E: { size: 8, read: (v, o, le) => Number(v.getBigInt64(o, le)), invalid: undefined },
  0x8F: { size: 8, read: (v, o, le) => Number(v.getBigUint64(o, le)), invalid: undefined },
  0x90: { size: 8, read: (v, o, le) => Number(v.getBigUint64(o, le)), invalid: undefined },
};

const SPORT_ENUM_TO_KEY = {
  0: 'generic', 1: 'running', 2: 'cycling', 4: 'fitness_equipment', 5: 'swimming',
  10: 'training', 11: 'walking', 12: 'cross_country_skiing', 13: 'alpine_skiing',
  15: 'rowing', 17: 'hiking', 19: 'paddling', 41: 'kayaking',
};

function fitSportKeyToLabel(key) {
  return ({
    running: 'Løb', cycling: 'Cykeltur', walking: 'Gåtur', hiking: 'Vandring',
    kayaking: 'Kajakroning', paddling: 'Kajakroning', rowing: 'Roning',
    alpine_skiing: 'Alpint skiløb', cross_country_skiing: 'Langrend',
    swimming: 'Svømning', training: 'Træning', fitness_equipment: 'Træning',
  })[key] || null;
}

function parseFitArrayBuffer(buf) {
  const view = new DataView(buf);
  const headerSize = view.getUint8(0);
  let offset = headerSize;
  const dataEnd = offset + view.getUint32(4, true);

  const localDefs = {}; // localType -> { littleEndian, globalNum, fields:[{num,size,baseType}], devFields:[{num,size}] }
  const points = [];
  let sessionSport = null;
  let sessionDistance = null;
  let sessionDuration = null;
  let sessionStart = null;

  function readField(le, baseTypeByte, o) {
    const baseType = FIT_BASE_TYPES[baseTypeByte & 0xFF] || FIT_BASE_TYPES[baseTypeByte & 0x1F];
    if (!baseType) return null;
    return baseType.read(view, o, le);
  }

  while (offset < dataEnd) {
    const headerByte = view.getUint8(offset);
    offset += 1;
    const isDefinition = (headerByte & 0x40) !== 0;
    const localType = headerByte & 0x0F;

    if (isDefinition) {
      offset += 1; // reserved
      const arch = view.getUint8(offset); offset += 1;
      const le = arch === 0;
      const globalNum = view.getUint16(offset, le); offset += 2;
      const numFields = view.getUint8(offset); offset += 1;
      const fields = [];
      let recordSize = 0;
      for (let i = 0; i < numFields; i++) {
        const fieldNum = view.getUint8(offset);
        const size = view.getUint8(offset + 1);
        const baseType = view.getUint8(offset + 2);
        fields.push({ num: fieldNum, size, baseType });
        recordSize += size;
        offset += 3;
      }
      let devFields = [];
      if (headerByte & 0x20) {
        const numDev = view.getUint8(offset); offset += 1;
        for (let i = 0; i < numDev; i++) {
          const size = view.getUint8(offset + 1);
          devFields.push({ size });
          recordSize += size;
          offset += 3;
        }
      }
      localDefs[localType] = { le, globalNum, fields, devFields, recordSize };
    } else {
      const def = localDefs[localType];
      if (!def) break; // corrupt/unsupported stream
      const rec = {};
      let o = offset;
      for (const f of def.fields) {
        const base = FIT_BASE_TYPES[f.baseType];
        if (base && !base.isString && f.size === base.size) {
          const val = base.read(view, o, def.le);
          if (base.invalid === undefined || val !== base.invalid) rec[f.num] = val;
        }
        o += f.size;
      }
      for (const df of def.devFields) o += df.size;
      offset = o;

      if (def.globalNum === 20) { // record
        const lat = rec[0], lon = rec[1], ts = rec[253], alt = rec[2];
        if (lat !== undefined && lon !== undefined) {
          points.push({
            lat: lat * (180 / 2 ** 31),
            lon: lon * (180 / 2 ** 31),
            ele: alt !== undefined ? (alt / 5) - 500 : null,
            t: ts !== undefined ? ts + FIT_EPOCH_OFFSET : null,
          });
        }
      } else if (def.globalNum === 18) { // session
        if (rec[5] !== undefined) sessionSport = SPORT_ENUM_TO_KEY[rec[5]] || null;
        if (rec[9] !== undefined) sessionDistance = rec[9] / 100; // meters
        if (rec[8] !== undefined) sessionDuration = rec[8] / 1000; // seconds
        if (rec[2] !== undefined) sessionStart = rec[2] + FIT_EPOCH_OFFSET;
      }
    }
  }

  const times = points.map(p => p.t).filter(t => t != null);
  const startTime = sessionStart != null ? sessionStart : (times[0] != null ? times[0] : null);
  const endTime = times.length ? times[times.length - 1] : null;

  return {
    points: points.map(p => [p.lat, p.lon]),
    elevations: points.map(p => p.ele),
    start_time: startTime != null ? new Date(startTime * 1000).toISOString() : null,
    end_time: endTime != null ? new Date(endTime * 1000).toISOString() : null,
    name: null,
    type: fitSportKeyToLabel(sessionSport),
    session_distance_m: sessionDistance,
    session_duration_s: sessionDuration,
  };
}
