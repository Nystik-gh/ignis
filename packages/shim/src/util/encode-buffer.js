export function encodeBuffer(buffer, encoding) {
  if (
    encoding === "buffer" ||
    encoding === null ||
    !window.Buffer.isEncoding(encoding)
  ) {
    return buffer;
  }

  return buffer.toString(encoding);
}
