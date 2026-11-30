// Wait for a newly selected patent plate before recording its first frame.
if (window.pressDemo?.ready) {
  let previousSource;
  window.productStudio = {duration:42, chapters:window.pressDemo.chapters, viewState:window.pressDemo.viewState, inspect:window.pressDemo.inspect, async renderAt(time) {
    const frame = window.pressDemo.renderFilm(time);
    const plate = document.getElementById('filmPlate');
    const image = plate.querySelector('img');
    if (!plate.hidden && image.src !== previousSource) {
      await image.decode();
      previousSource = image.src;
    }
    return frame;
  }};
}
