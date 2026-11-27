const stopAngles = {
  desktop: [-13, 13, -17, -1],
  mobile: [-10, 11, -13, -1],
};

const endpointPoses = [
  { yaw: -11, pitch: 9 },
  { yaw: 339, pitch: -13 },
  { yaw: 718, pitch: 17 },
  { yaw: 728, pitch: 2 },
];
const rollArcs = [36, -143, 69];
const pitchArcs = [43, -59, 54];

const mix = (from, to, amount) => from + (to - from) * amount;

export const mobileFrameCounts = [48, 64, 40];

export function bottleStopAngle(stop, mobile = false) {
  return stopAngles[mobile ? 'mobile' : 'desktop'][stop];
}

export function bottlePose(stage, progress, mobile = false) {
  const ease = progress * progress * (3 - 2 * progress);
  const arc = progress > 0 && progress < 1 ? Math.sin(progress * Math.PI) : 0;
  const from = endpointPoses[stage];
  const to = endpointPoses[stage + 1];

  return {
    angle: mix(bottleStopAngle(stage, mobile), bottleStopAngle(stage + 1, mobile), ease)
      + rollArcs[stage] * arc * (mobile ? .82 : 1),
    yaw: mix(from.yaw, to.yaw, ease) + (stage === mobileFrameCounts.length - 1 ? 42 * arc : 0),
    pitch: mix(from.pitch, to.pitch, ease) + pitchArcs[stage] * arc,
  };
}
