// QymCAD reads its own files and CAD files such as STEP and IGES; it takes the file as its only argument.
const KINDS = new Set(['qcad', 'qpart', 'step', 'stp', 'iges', 'igs', 'stl', 'obj', 'ply', 'gltf', 'glb', '3mf', 'amf']);
export const part = { id: 'qymcad', name: 'QymCAD', opener: { opens: (k) => KINDS.has(k), args: (file) => [file] } };
