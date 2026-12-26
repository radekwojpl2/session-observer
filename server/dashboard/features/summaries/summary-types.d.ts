// What the model said of a session.
type ModelSummary = NonNullable<DashboardSession['modelSummary']>;
type TurnResult = NonNullable<ModelSummary['result']>;
type TurnProgress = NonNullable<ModelSummary['progress']>;
