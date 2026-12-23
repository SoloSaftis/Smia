// Blender opens its own files directly and imports the others with one line of its Python.
const IMPORT = { stl: 'bpy.ops.wm.stl_import', obj: 'bpy.ops.wm.obj_import', ply: 'bpy.ops.wm.ply_import', gltf: 'bpy.ops.import_scene.gltf', glb: 'bpy.ops.import_scene.gltf', fbx: 'bpy.ops.import_scene.fbx' };
const kind = (file) => /\.([^./\\]+)$/.exec(file)?.[1].toLowerCase() ?? '';

export const part = {
  id: 'blender', name: 'Blender',
  opener: {
    opens: (k) => k === 'blend' || Object.hasOwn(IMPORT, k),
    // An empty scene, then the model. JSON is a valid Python string literal, so no file name can end the string.
    args: (file) => (kind(file) === 'blend' ? [file] : ['--python-expr', `import bpy\nbpy.ops.wm.read_homefile(use_empty=True)\n${IMPORT[kind(file)]}(filepath=${JSON.stringify(file)})`]),
  },
};
