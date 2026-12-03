import assert from 'node:assert/strict';
import test from 'node:test';
import {inventoryRoomShaders} from './build-room-nodes.mjs';

test('reads only real RoomShader nodes regardless of attribute order and quotes', () => {
  const source = [
    'const label = \'<RoomShader effect="fake" />\'; // 教室',
    'const water = <RoomShader fragmentShader = { `void main() { /* /> */ }` }',
    "  effect='water' vertexShader={source.vertex} />;",
    'const rocks = <RoomShader {...material} effect={"rocks"} fragmentShader={alternate} />;',
  ].join('\n');
  assert.deepEqual(inventoryRoomShaders('rooms.tsx', source), [
    {key:'water', location:'rooms.tsx:2', shaders:['source.vertex', '`void main() { /* /> */ }`']},
    {key:'rocks', location:'rooms.tsx:4', shaders:['material.vertexShader', 'alternate']},
  ]);
});

test('rejects duplicate effects across files with both locations', () => {
  const seen = new Map();
  const source = 'const water = <RoomShader effect="water" vertexShader={v} fragmentShader={f} />;';
  inventoryRoomShaders('first.tsx', source, seen);
  assert.throws(() => inventoryRoomShaders('second.tsx', '\n\n' + source, seen),
    /second\.tsx:3: Duplicate RoomShader effect "water" \(first at first\.tsx:1\)/);
});

test('rejects a RoomShader it cannot extract and reports the JSX line', () => {
  assert.throws(() => inventoryRoomShaders('room.tsx', '\nconst view = <RoomShader effect={current} />;'),
    /room\.tsx:2: RoomShader effect must be a literal identifier/);
  assert.throws(() => inventoryRoomShaders('room.tsx', '\nconst view = <RoomShader effect="water" {...props} />;'),
    /room\.tsx:2: Unsupported RoomShader spread/);
});
