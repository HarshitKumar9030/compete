import test from 'node:test';
import assert from 'node:assert/strict';
import { drawBoard, numberMoves, parseReason, positionPrompt, resolveMove } from '../server/chess-prompt.mjs';

const legal = [
  { san: 'e4', uci: 'e2e4' }, { san: 'Nf3', uci: 'g1f3' }, { san: 'O-O', uci: 'e1g1' },
  { san: 'a8=Q+', uci: 'a7a8q' }, { san: 'bxc6', uci: 'b5c6' }, { san: 'Bxc6', uci: 'd5c6' },
];
const early = (text) => resolveMove(text, legal, false).uci;
const final = (text) => resolveMove(text, legal, true).uci;

test('waits until a streamed move is complete', () => {
  assert.equal(early('MOVE a7a8'), null);
  assert.equal(early('MOVE a7a8q'), null);
  assert.equal(early('MOVE a7a8q |'), 'a7a8q');
  assert.equal(early('MOVE e2e4 | Center'), 'e2e4');
  assert.equal(final('MOVE e2e4'), 'e2e4');
});

test('accepts the other ways models write a move', () => {
  assert.equal(final('MOVE Nf3 | Develops'), 'g1f3');
  assert.equal(final('**MOVE:** `e2-e4`'), 'e2e4');
  assert.equal(final('MOVE O-O | Safe king'), 'e1g1');
  assert.equal(final('MOVE a8=Q | New queen'), 'a7a8q');
  assert.equal(final('MOVE bxc6'), 'b5c6');
  assert.equal(final('MOVE Bxc6'), 'd5c6');
  assert.equal(final('I would play g1f3 here.'), 'g1f3');
});

test('does not guess', () => {
  assert.equal(final('Either e2e4 or g1f3.'), null);
  assert.equal(final('I resign'), null);
  assert.deepEqual(resolveMove('MOVE e2e5 | Bold', legal, true), { uci: null, tried: 'e2e5' });
});

test('reads the reason', () => {
  assert.equal(parseReason('MOVE e2e4 | Takes the center.\n'), 'Takes the center.');
  assert.equal(parseReason('MOVE e2e4'), '');
});

test('draws the board and numbers moves', () => {
  const board = drawBoard('7k/P7/8/8/8/8/8/K7 w - - 0 1').split('\n');
  assert.equal(board[0], '8 . . . . . . . k');
  assert.equal(board[1], '7 P . . . . . . .');
  assert.equal(numberMoves(['e4', 'c5', 'Nf3']), '1. e4 c5 2. Nf3');
});

test('prompt names the side to move', () => {
  const p = positionPrompt({ fen: '7k/8/8/8/8/8/8/K7 b - - 0 1', sans: [], legal: [{ san: 'Kg8', uci: 'h8g8' }] });
  assert.match(p, /You are Black/);
  assert.match(p, /Kg8 = h8g8/);
});
