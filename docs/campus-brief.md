# Spatial Agent Campus: the brief

The user's own words, unabridged. `campus-design.md` says how it is built. Where the two disagree, this one counts.

## Objective

Extend the existing `agent_dashboard` with an interactive, procedurally generated 2D campus inspired by top-down pixel-art RPGs and the memory palace technique. Represent AI agents as workers operating computers within buildings, departments and workspaces.

The objective is to make managing large numbers of agents across multiple concurrent projects intuitive, efficient, enjoyable and visually memorable.

This is primarily a productivity tool with a game-like interface. Performance, visual clarity, spatial memory and ease of interaction take priority over graphical complexity.

## Integration with the existing dashboard

The campus should be an optional **Game Visualisation** mode, accessible through a button in the existing dashboard.

- Users must be able to switch seamlessly between the conventional dashboard and the game visualisation.
- Both views must reflect the same underlying data and real-time agent activity.
- Switching views must not interrupt agents or lose application state.
- The existing dashboard must remain fully functional and available.

The spatial interface is expected to provide the greatest value when many agents are working simultaneously across different projects, departments and tasks.

## Spatial hierarchy

- **Campus:** All projects.
- **Buildings:** Individual projects.
- **Rooms and wings:** Subprojects, departments and task groups.
- **Work areas:** Tasks and subtasks.
- **Workstations:** Individual agents.
- **Managers:** Orchestrators.
- **Computer screens:** Agent conversations, terminal activity, progress and controls.

The environment should dynamically accommodate the existing organisational hierarchy.

## Navigation

**Character-based navigation must be the default experience within Game Visualisation.**

- The user controls a character using WASD or arrow keys, moving around the campus, entering buildings, visiting departments and approaching agents, as in a classic Pokémon-style RPG.
- Approaching an agent or workstation allows the user to interact with it through a keyboard shortcut.
- The purpose of physical exploration is to encourage spatial familiarity and long-term memory formation.
- Mouse-based navigation, including clicking, panning, zooming and direct selection, must also be available.
- Global search, keyboard shortcuts, breadcrumbs and instant jumps to any project, department or agent must be supported.
- Users should be able to alternate seamlessly between character-based movement and mouse navigation.

Physical exploration should be the primary experience but never a mandatory productivity bottleneck.

## Deterministic generation and spatial memory

The campus should function as a persistent memory palace.

- Generate the environment deterministically from structured configuration, stable entity identifiers and a world seed.
- Maintain persistent spatial assignments for buildings, rooms, workstations and landmarks.
- Adding, removing, renaming or archiving entities must not unexpectedly rearrange existing spaces.
- Expand the campus incrementally as new projects and departments are created.
- Preserve the locations of archived projects and workspaces.
- Use distinctive architectural features, landmarks, colours and layouts to make different locations memorable.
- Allow users to explicitly customise or reorganise their campus if desired.

Identical campus configurations should produce identical spatial environments.

## Agent visualisation

Each agent should be represented by a recognisable character at a workstation.

Users must be able to distinguish at a glance:

- The agent's name or identifier.
- Its harness, such as Claude Code, Codex or Gemini CLI.
- Its current model.
- Its role and assigned task.
- Its current status and available progress information.
- Whether it requires human intervention.

Use consistent character designs, icons, colours, compact labels and restrained animations to communicate this information.

Visual behaviour should reflect real agent events. For example:

- A working agent types at its computer.
- An agent running tests displays an appropriate activity indicator.
- An agent requiring permission displays a prominent warning.
- A completed task displays a success indicator.
- A failed agent displays an error indicator.
- An orchestrator delegating work can visually communicate with another agent.

These behaviours should be deterministic and event-driven, without additional LLM calls.

## Project and department visualisation

Every building and room must clearly communicate what work is happening inside it.

Display relevant information such as:

- Project or department name.
- Current objectives.
- Active tasks, such as “Implementing authentication” or “UI/UX development.”
- Number of active, idle, blocked and completed agents.
- Overall task progress, where available.
- Outstanding issues and required human interventions.

Support progressive disclosure through semantic zooming:

- **Campus level:** Aggregate project status.
- **Building level:** Departments, objectives and task progress.
- **Room level:** Individual agents and their assignments.
- **Workstation level:** Detailed agent activity and controls.

Users should understand who is doing what, where work is happening and what requires attention without inspecting every agent individually.

## Agent interaction

Interacting with an agent or workstation should open the existing dashboard functionality:

- Conversation and prompts.
- Terminal access where supported.
- Live tool activity and logs.
- Task descriptions and progress.
- Git changes.
- Permission requests.
- Model selection.
- Agent management controls.

Reuse existing components and functionality rather than implementing parallel agent management systems.

## Campus portability

Allow entire campuses to be exported, imported, duplicated, shared and version-controlled through a documented, versioned JSON-based format or equivalent portable configuration.

Support three export levels:

- **Blueprint:** Spatial layout, organisational hierarchy and agent roles.
- **Template:** Blueprint plus prompts, model preferences, tools, workflows and dependencies.
- **Snapshot:** Template plus tasks, progress and available conversation history.

Users should be able to publish, fork, modify and reproduce entire AI organisations through GitHub.

Imported campuses must retain their original spatial arrangement and organisational structure. Machine-specific paths, accounts and provider configurations should be remappable.

Exclude credentials and secrets. Imported configurations must not automatically execute agents or grant permissions.

## Technical requirements

- Evaluate PixiJS, Phaser or another lightweight 2D rendering engine based on performance and suitability.
- Reuse existing backend infrastructure, agent state, events and interaction panels.
- Keep the rendering engine independent from agent execution and orchestration.
- Use persistent spatial allocation alongside deterministic procedural generation.
- Support hundreds of agents and multiple projects while maintaining responsiveness.
- Implement viewport culling, sprite batching, texture atlases, level-of-detail rendering and event-driven updates where appropriate.
- Minimise CPU, GPU and memory consumption, particularly when idle or running in the background.
- Reuse existing agent summaries and task descriptions to communicate contextual activity.
- Avoid unnecessary LLM calls, dependencies and architectural complexity.
- Use original or appropriately licensed pixel-art assets.

## Implementation strategy

1. Inspect the existing repository and architecture.
2. Identify reusable components, data models, APIs and event streams.
3. Build a functional campus prototype using the existing demo mode.
4. Implement deterministic generation and persistent spatial allocation.
5. Implement character-based navigation, interactions and optional mouse controls.
6. Connect the campus to real-time agent and project data.
7. Integrate existing agent interaction panels.
8. Implement visual identification of harnesses, models, tasks and agent states.
9. Implement campus export and import.
10. Benchmark performance, scalability and navigation efficiency.
11. Refine visual clarity, usability and graphical polish.

## Acceptance criteria

- Users can seamlessly switch between the conventional dashboard and Game Visualisation.
- Character-based movement is the default within the campus.
- Any project, department or agent can also be accessed directly within seconds.
- Spatial positions remain stable across sessions and organisational changes.
- Agent harnesses, models, assignments and statuses are immediately recognisable.
- Buildings and rooms communicate their current work and progress.
- Exporting and importing a campus reproduces its spatial and organisational structure.
- The application remains responsive with hundreds of agents.
- Existing dashboard functionality remains unaffected.

## Guiding principle

**Space is organisational memory.**

The interface should become easier and faster to navigate as users develop familiarity with their campus. The game-like experience should make managing AI organisations more enjoyable without compromising productivity, performance or control.
