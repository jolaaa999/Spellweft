import type { Animate, Tool, V } from "../sculpt";
import { cloak, gown, tunic } from "./costume";
import { designFor } from "./forms";
import { ornaments } from "./finials";
import { headwear } from "./headwear";
import { buildArm, buildLeg, hipY } from "./limbs";
import { animateHero } from "./motion";
import { eyeY, headY, portrait } from "./portrait";
import { wand } from "./wands";

/** Bind-space +Z is front. The right hand is on +X, on the viewer's left
 * when facing the camera. Only pose matrices change during play. */
export function craftHero(t: Tool, characterId: string): Animate {
  const d = designFor(characterId);
  const torso = t.joint([0, hipY, 0]);
  const head = t.joint([0, headY, 0], torso);
  const eyes = t.joint([0, eyeY, 0.296], head);
  const hat = t.joint([0, 1.461, 0], head);
  const clasp: V = [0, .909, -.119];
  const cape = t.joint(clasp, torso);
  const hem = t.joint([0, .714, -.228], cape);
  const skirt = t.joint([0, hipY, 0]);

  tunic(t.use(torso), d);
  portrait(t, d, head, eyes);
  headwear(t.use(hat), d);
  t.use(cape).mark("clasp", clasp);
  const edge = cloak(t, d);
  t.use(hem).mark("hem", edge);
  gown(t.use(skirt), d);

  const right = buildArm(t, d, 1, torso);
  const left = buildArm(t, d, -1, torso);
  const mechanism = wand(t, d, right.wrist);
  const rear = buildLeg(t, d, 1);
  const lead = buildLeg(t, d, -1);
  t.use(hat).mark("crown", [0, 1.65, -.06]);
  const trim = ornaments(t, d, hat);
  const animate = animateHero(d, { torso, head, eyes, hat, cape, hem, skirt, right, left, rear, lead });
  t.use(0);
  return (pose, motion) => {
    animate(pose, motion);
    mechanism(pose, motion);
    trim(pose, motion);
  };
}
