// Offline only. Compile the project's authored scenery GLSL to ordinary TSL
// modules using the transpiler from our pinned Three. No shader parser, eval,
// second context, or general runtime translator is shipped to the headset.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer, parseSync, Visitor} from 'vite';
import GLSLDecoder from 'three/addons/transpiler/GLSLDecoder.js';
import Linker from 'three/addons/transpiler/Linker.js';
import TSLEncoder from 'three/addons/transpiler/TSLEncoder.js';
const dir = 'src/mmdVrShowcase';
const output = 'scripts/webgpu-actor/roomPrograms.generated.js';
const shaderProps = ['vertexShader', 'fragmentShader'];

export function inventoryRoomShaders(file, source, seen = new Map()) {
  if (!source.includes('RoomShader')) return [];
  const position = offset => `${file}:${source.slice(0, offset).split('\n').length}`;
  const parsed = parseSync(file, source);
  const syntaxError = parsed.errors.find(error => error.severity === 'Error');
  if (syntaxError) throw Error(`${position(syntaxError.labels[0]?.start ?? 0)}: ${syntaxError.message}`);

  const effects = [];
  new Visitor({ JSXOpeningElement(node) {
    if (node.name.type !== 'JSXIdentifier' || node.name.name !== 'RoomShader') return;
    const location = position(node.start);
    const fail = message => { throw Error(`${location}: ${message}`); };
    const explicit = new Set(), shaders = new Map();
    let key;
    for (const attr of node.attributes) {
      if (attr.type === 'JSXSpreadAttribute') {
        // DistantSystem uses one module-scoped material for the planet and rocks.
        if (attr.argument.type !== 'Identifier' || attr.argument.name !== 'material') fail('Unsupported RoomShader spread; spell out the shader sources');
        for (const prop of shaderProps) shaders.set(prop, `material.${prop}`);
        continue;
      }
      const name = attr.name.name;
      if (name !== 'effect' && !shaderProps.includes(name)) continue;
      if (explicit.has(name)) fail(`Duplicate RoomShader attribute "${name}"`);
      explicit.add(name);
      const value = attr.value?.type === 'JSXExpressionContainer' ? attr.value.expression : attr.value;
      if (name === 'effect') {
        key = value?.type === 'TemplateLiteral' && !value.expressions.length ? value.quasis[0].value.cooked : value?.value;
        if (typeof key !== 'string' || !/^[A-Za-z_]\w*$/.test(key)) fail('RoomShader effect must be a literal identifier');
      } else if (value?.type === 'Literal' && typeof value.value === 'string') {
        shaders.set(name, JSON.stringify(value.value));
      } else if (['Identifier', 'MemberExpression', 'TemplateLiteral'].includes(value?.type)) {
        shaders.set(name, source.slice(value.start, value.end));
      } else {
        fail(`Unsupported RoomShader ${name} source`);
      }
    }
    if (!key) fail('Missing RoomShader effect');
    if (shaderProps.some(prop => !shaders.has(prop))) fail(`Missing shader source for RoomShader "${key}"`);
    if (seen.has(key)) fail(`Duplicate RoomShader effect "${key}" (first at ${seen.get(key)})`);
    seen.set(key, location);
    effects.push({key, location, shaders: shaderProps.map(prop => shaders.get(prop))});
  } }).visit(parsed.program);
  return effects;
}

async function readRoomShaders() {
  const modules = new Map(), seen = new Map();
  for (const name of fs.readdirSync(dir, {recursive:true}).filter(name => name.endsWith('.tsx'))) {
    const file = path.resolve(dir, name).replaceAll('\\', '/');
    const effects = inventoryRoomShaders(file, fs.readFileSync(file, 'utf8'), seen);
    if (!effects.length) continue;
    const factories = effects.map(({key, shaders}) => `[${JSON.stringify(key)}]:()=>[${shaders.join(',')}]`);
    // The pool's inline GLSL uses the same layout alias as its Water component.
    const setup = effects.some(({key}) => key === 'pool') ? 'const w=POOL.water;' : '';
    const append = `\nexport function __roomPrograms(){${setup}return {${factories.join(',\n')}};}`;
    modules.set(file, {effects, append});
  }

  const server = await createServer({configFile:false, logLevel:'error', publicDir:false,
    server:{middlewareMode:true, hmr:false, watch:null}, plugins:[{
      name:'room-source-inventory', enforce:'pre',
      transform(source, id) {
        const authored = modules.get(id.replaceAll('\\', '/'));
        if (authored) return source + authored.append;
      },
    }],
  });
  const sources = new Map();
  try {
    for (const [file, {effects}] of modules) {
      const mod = await server.ssrLoadModule('/' + path.relative('.', file).replaceAll('\\', '/'));
      const read = mod.__roomPrograms();
      for (const {key, location} of effects) {
        try {
          const [vertex, fragment] = read[key]();
          if (typeof vertex !== 'string' || typeof fragment !== 'string') throw Error('Expected GLSL strings');
          sources.set(key, {vertex, fragment, location});
        } catch (error) {
          throw Error(`${location}: Reading RoomShader "${key}": ${error.message}`, {cause:error});
        }
      }
    }
  } finally {
    await server.close();
  }
  return sources;
}
const imports=new Set(['attribute','varyingProperty','varying','vec4','mat3','transpose','property','Fn','uv','positionGeometry','normalGeometry','cameraPosition','cameraViewMatrix','cameraProjectionMatrix','cameraNormalMatrix','modelNormalMatrix','modelWorldMatrix','modelViewMatrix','viewportSize']);
const builtins={position:'positionGeometry',normal:'normalGeometry',uv:'uv()',color:"attribute('color','vec3')",cameraPosition:'cameraPosition',viewMatrix:'cameraViewMatrix',modelMatrix:'modelWorldMatrix',normalMatrix:'cameraNormalMatrix.mul(modelNormalMatrix)',modelViewMatrix:'modelViewMatrix',projectionMatrix:'cameraProjectionMatrix',gl_PointCoord:'uv()'};
function clean(src,flags){const stack=[];return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,'').split('\n').filter(line=>{const m=line.trim().match(/^#(\w+)\s*(.*)$/);if(m){const [,op,k]=m;if(op==='ifdef'||op==='ifndef')stack.push(flags.has(k)===(op==='ifdef'));else if(op==='else')stack[stack.length-1]=!stack.at(-1);else if(op==='endif')stack.pop();else if(op!=='include')throw Error('Unknown shader directive '+op);return false;}return stack.every(Boolean);}).join('\n');}
function compile(raw,stage,flags,vars,key){
  let src=clean(raw,flags);
  // Expand paired outputs from the Bezier derivative helper. r187's transpiler
  // treats GLSL out arguments as copies, unlike the original vertex program.
  if(src.includes('void spine(')){const re=/void spine\(float lane, float t, out vec3 p, out vec3 d\)\s*\{([\s\S]*?d=normalize\([^;]*;)[\s\n]*\}/;if(!re.test(src))throw Error('Update dust spine signature');src=src.replace(re,(_,body)=>['p','d'].map(k=>`vec3 spine_${k}(float lane,float t){vec3 p,d;${body}return ${k};}`).join('\n')).replace(/vec3 p,d;\s*spine\(lane,t,p,d\);/,'vec3 p=spine_p(lane,t),d=spine_d(lane,t);');}
  src=src.replace(/if\(amount<=0\.\)return vec3\(0\.\);/g,'');
  // A function parameter with only component assignments isn't identified as
  // mutable by the linker. Copy the input, never assign into vertex attributes.
  src=src.replace('vec3 tumble(vec3 p,vec2 a,vec2 b){','vec3 tumble(vec3 inputP,vec2 a,vec2 b){vec3 p=inputP;');
  const local=new Map();src=src.replace(/\b(attribute|uniform|varying)\s+(\w+)\s+([^;]+);/g,(_,kind,type,list)=>{for(const name of list.split(',').map(s=>s.trim())){if(!/^\w+$/.test(name))throw Error(name);if(!vars.has(name))vars.set(name,{kind,type});local.set(name,'rr_'+name);}return '';});
  for(const name of Object.keys(builtins))if(!local.has(name)&&new RegExp('\\b'+name+'\\b').test(src)){vars.set('builtin_'+name,{kind:'builtin',type:name});local.set(name,'rr_builtin_'+name);}
  // Rename accessors but not GLSL swizzles.
  src=src.replace(/(?<!\.)\b[A-Za-z_]\w*\b/g,s=>local.get(s)??s);
  src=src.replace(/void\s+main\s*\(\s*\)\s*\{/,'vec4 roomMain(){vec4 rrResult;'+(key==='catalogue'&&stage==='v'?'float rrSize;':''));
  src=src.replaceAll('gl_PointSize','rrSize').replaceAll(stage==='v'?'gl_Position':'gl_FragColor','rrResult');
  const ret=key==='catalogue'&&stage==='v'?'rrResult.xy+=(rr_corner.xy*rrSize*2./rr_viewport)*rrResult.w;':'';
  src=src.trim().replace(/\}\s*$/,ret+'return rrResult;}');
  const ast=new GLSLDecoder().parse(src);new Linker().process(ast);
  for(const s of ast.body)if(s.isFunctionDeclaration)s.layout=false;
  class RoomEncoder extends TSLEncoder {
    emitExpression(node,...args){
      if(node?.isUnary&&node.type==='-'&&node.expression.isNumber&&node.parent?.isOperator&&!node.parent.isNumericExpression){this.addImport('float');return `float(-${node.expression.value})`;}
      return super.emitExpression(node,...args);
    }
    emitVariables(node,root=true){
      // The stock encoder attaches .toVar() after the entire comma list.
      // Each local owns its storage, including locals with swizzle writes.
      const next=node.next;node.next=null;if(node.value&&node.parent?.isProgram!==true)node.needsToVar=true;
      const s=super.emitVariables(node,root);node.next=next;return s+(next?', '+this.emitVariables(next,false):'');
    }
  }
  const enc=new RoomEncoder(),code=enc.emit(ast);const imp=code.match(/import \{([^}]+)\}/)?.[1]??'';
  for(const s of imp.split(',').map(x=>x.trim()).filter(Boolean))imports.add(s);
  return code.replace(/^[\s\S]*?from 'three\/tsl';/,'').replace(/\bexport const /g,'const ').trim();
}
function bindingExpression(key, name, {kind, type}) {
  switch (kind) {
    case 'attribute': return `attribute('${name}','${type}')`;
    case 'varying': return `varyingProperty('${type}','scene_${name}')`;
    case 'uniform': return `read('${name}','${type}')`;
    case 'builtin':
      if (key === 'catalogue' && type === 'position') return `attribute('starDirection','vec3')`;
      // Use only the vertex-visible view matrix for the eye. Sharing r187's
      // fragment-only cameraPositions layout with a sky vertex pass is invalid.
      if (type === 'cameraPosition') return 'varying(transpose(mat3(cameraViewMatrix)).mul(cameraViewMatrix.element(3).xyz.negate()))';
      if (Object.hasOwn(builtins, type)) return builtins[type];
      break;
  }
  throw Error(`Unknown shader binding ${name} (${kind} ${type})`);
}

async function main(check) {
  const sources = await readRoomShaders(), factories = [];
  const factoryLocations = new Map();
  for (const key of [...sources.keys()].sort()) {
    const {vertex, fragment, location} = sources.get(key);
    const variants = key === 'mineral' ? [[], ['HALITE']] : key === 'rocks' ? [['ROCK_BATCH']] : [[]];
    for (const flags of variants) {
      const id = key + (flags.includes('HALITE') ? 'Halite' : '');
      if (factoryLocations.has(id)) throw Error(`${location}: Duplicate shader variant "${id}" (first at ${factoryLocations.get(id)})`);
      factoryLocations.set(id, location);
      try {
        const vars = new Map(), defines = new Set(flags);
        const vs = compile(vertex, 'v', defines, vars, key);
        const fsrc = compile(fragment, 'f', defines, vars, key);
        const bind = [...vars]
          .filter(([name]) => new RegExp('\\brr_' + name + '\\b').test(vs + fsrc))
          .map(([name, declaration]) => `const rr_${name}=${bindingExpression(key, name, declaration)};`)
          .join('\n');
        factories.push(`export function ${id}(read){\n${bind}\n${key==='catalogue'?'const rr_corner=positionGeometry,rr_viewport=viewportSize;':''}\nconst vertexNode=(()=>{${vs}\nreturn roomMain();})();\nconst fragmentNode=(()=>{${fsrc}\nreturn roomMain();})();\nreturn {vertexNode,fragmentNode};\n}`);
      } catch (error) {
        throw Error(`${location}: Compiling ${id}: ${error.message}`, {cause:error});
      }
    }
  }
  const text = `// Generated by node scripts/build-room-nodes.mjs (Three r187). Edit the authored room shaders.\nimport {${[...imports].sort().join(',')}} from 'three/tsl';\n\n${factories.join('\n\n')}\n`;
  if (check) {
    if (fs.readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== text) throw Error('Stale WebGPU scene programs');
  } else {
    fs.writeFileSync(output, text);
  }
  console.log(factories.length + ' authored scenery shader variants');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.includes('--check'));
}
