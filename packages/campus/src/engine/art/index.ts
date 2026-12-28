import { drawTown } from './town.ts';
import type { Sheet } from '../atlas.ts';
import { drawBuildings } from './building.ts';
import { drawGround } from './ground.ts';
import { drawLandmarks, drawSigns } from './landmarks.ts';
import { drawPeople } from './people.ts';
import { drawProps } from './props.ts';

export function drawAll(sheet: Sheet) {
  drawGround(sheet);
  drawTown(sheet);
  drawBuildings(sheet);
  drawPeople(sheet);
  drawProps(sheet);
  drawLandmarks(sheet);
  drawSigns(sheet);
}
