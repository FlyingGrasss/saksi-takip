import { deflateRawSync } from "node:zlib";

// zlib.crc32 only exists since Node 20.15 and 22.2; this works on every version.
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const DEFLATE = 8;
/** 1 January 1980, the first day a ZIP can hold; the entry time means nothing here. */
const DOS_DATE = 0x21;

/** A small ZIP: ASCII names, no folders, far below the 4 GB and 65,535 entry limits. */
export function zip(files: { name: string; content: string }[]): Buffer<ArrayBuffer> {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;

  for (const { name, content } of files) {
    const path = Buffer.from(name, "ascii");
    const data = Buffer.from(content, "utf8");
    const packed = deflateRawSync(data);

    // Version 2.0, flags, method, time, date, CRC, both sizes, name length, no extra field.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(DEFLATE, 4);
    shared.writeUInt16LE(DOS_DATE, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(path.length, 22);

    parts.push(Buffer.from("PK\x03\x04", "latin1"), shared, path, packed);

    // Comment length, disk number and attributes stay zero; the last field is the position.
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), shared, tail, path);
    offset += 4 + shared.length + path.length + packed.length;
  }

  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
