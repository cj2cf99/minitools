import test from 'node:test';
import assert from 'node:assert/strict';
import {currentStack, visualStack} from './preview/appearance.js';

const ids = meta => visualStack(meta).map(group => group.id);
const part = (id, display_group, occluded_by=[]) => ({id, display_group, occluded_by});

test('没有遮挡的部件按装饰、衣服、人物排列，同类组成一个平面', () => {
  const meta = {parts: [part('trousers','lower'), part('head','face'), part('coat','upper'),
    part('badge','ornament'), part('pin','ornament'), part('boots','shoes')]};
  assert.deepEqual(ids(meta), ['ornament','upper','lower','shoes','face']);
  assert.deepEqual(visualStack(meta)[0].parts.map(p=>p.id).sort(), ['badge','pin']);
});

test('手横在上衣前时，只前移真实遮挡物，上衣和下装仍然相邻', () => {
  const meta = {parts: [part('top','upper',['palm']),part('skirt','lower'),part('ribbon','ornament'),
    part('palm','tips'),part('fringe','front'),part('features','face',['fringe'])]};
  assert.deepEqual(ids(meta), ['ornament','tips','upper','lower','front','face']);
});

test('父件与细片的遮挡关系均生效，可读取旧的部件编号', () => {
  const meta={parts:[{id:'torso',occluded_by:['dress']},{id:'head',occluded_by:['hair-front']},
    {id:'dress'},{id:'hair-front'},{id:'hair-back'},{id:'hand-right'}],
    details:{dress:[{id:'bodice',occluded_by:['neck-bow']},{id:'skirt'},{id:'neck-bow',label:'领结'}]}};
  assert.deepEqual(ids(meta), ['ornament','upper','lower','front','face','tips','body','rear']);
  assert.deepEqual(currentStack(meta,{look:{baseOnly:true}}).map(p=>p.id), ['front','face','tips','body','rear']);
});

test('单只手遮住裙边时，另一只手和袜面仍在人物层', () => {
  const meta={parts:[part('hand-left','tips'),part('hand-right','tips'),part('sock','tips',['buckle']),
    part('buckle','shoes'),part('coat','upper'),part('hem','lower',['hand-left']),part('pin','ornament')]};
  const stack=visualStack(meta);
  assert.deepEqual(stack.map(group=>group.id), ['ornament','tips-hand-left','upper','lower','shoes','tips']);
  assert.deepEqual(stack[1].parts.map(p=>p.id), ['hand-left']);
  assert.deepEqual(stack.at(-1).parts.map(p=>p.id).sort(), ['hand-right','sock']);
});
