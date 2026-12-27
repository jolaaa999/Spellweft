import type { ExpeditionBiome as Biome } from "../expedition/types";

/** 地区的天光会同时落在过门远景、营地灯和场景环境光。近景要保留敌方猩红预警的红色通道。 */
export interface Sky {
  top: string; horizon: string; ink: string; ridge: string; mist: string;
  glow: number;
  sky: readonly [number, number, number];
  earth: readonly [number, number, number];
  sun: readonly [number, number, number];
  fog: readonly [number, number, number];
  density: number;
}

export const SKIES: Record<Biome, Sky> = {
  forest: {
    top:"#0d3040",horizon:"#e7cd81",ink:"#081e27",ridge:"#16534d",mist:"#75b999",glow:0xd2f995,
    sky:[.63,.81,.98],earth:[.27,.31,.19],sun:[1.025,.96,.78],fog:[.054,.127,.136],density:.013,
  },
  mine: {
    top:"#191932",horizon:"#ea8a45",ink:"#140f21",ridge:"#502734",mist:"#ac6050",glow:0xffbf70,
    sky:[.65,.742,.975],earth:[.39,.23,.15],sun:[1.033,.877,.72],fog:[.124,.078,.093],density:.0136,
  },
  fungal: {
    top:"#111831",horizon:"#7ad9ab",ink:"#07152a",ridge:"#27375a",mist:"#6786ac",glow:0x74ffda,
    sky:[.64,.76,1.05],earth:[.23,.37,.31],sun:[.937,.993,.81],fog:[.048,.117,.146],density:.014,
  },
  ruins: {
    top:"#172349",horizon:"#ffc581",ink:"#12182a",ridge:"#593962",mist:"#bc808a",glow:0xffdf90,
    sky:[.64,.746,1.04],earth:[.34,.246,.18],sun:[1.05,.94,.763],fog:[.123,.086,.15],density:.0123,
  },
  ice: {
    top:"#0a234d",horizon:"#c3f8fa",ink:"#091b35",ridge:"#225986",mist:"#63bade",glow:0x92f3ff,
    sky:[.66,.84,1.024],earth:[.26,.318,.396],sun:[.971,.966,.912],fog:[.094,.17,.246],density:.0143,
  },
  abyss: {
    top:"#120d2b",horizon:"#dc92cd",ink:"#100e26",ridge:"#42255c",mist:"#945db2",glow:0xdfaaff,
    sky:[.718,.707,1.057],earth:[.32,.177,.3],sun:[1,.884,.86],fog:[.113,.063,.188],density:.014,
  },
};

export function isRealm(id: unknown): id is Biome {
  return typeof id === "string" && Object.hasOwn(SKIES, id);
}
