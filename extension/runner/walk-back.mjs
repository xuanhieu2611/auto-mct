// After a death sends the character to town, walks back to where training started and trains again with
// the same settings, after every death, as the user chose. Tự Đánh shows the return trip's Stop
// button and asks for teleport approval when required. A trip that doesn't arrive ends the chain.
// `goBack(home)` resolves with { arrived, message }, and
// `resume(settings, home)` starts training and resolves with a note if it couldn't.
export function createWalkBack({ goBack, resume }) {
  return {
    // Resolves with a note for the training status, or '' once training is running again.
    async afterDeath(home, settings) {
      const trip = await goBack(home);
      if (!trip.arrived) return `Chưa về được chỗ luyện. ${trip.message}`.trim();
      return (await resume(settings, home)) || '';
    },
  };
}
