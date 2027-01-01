export { solveLeg, type LegSolution } from './ik.ts';
export { isPlanted, holdFraction, newGait, stepGait, strideOf, type GaitState } from './gait.ts';
export { RigController, type Ground, type LegSpec, type RigFrame, type Skeleton } from './controller.ts';
export type { V3 } from './vec.ts';
export { EffortEstimator, MUSCLES, MuscleOverlay, type EffortFrame, type EffortOptions, type Muscle, type Side } from './effort.ts';
