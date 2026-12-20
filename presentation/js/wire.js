/* A taut SVG wire that can be connected, plucked like a string, and carry a pulse. */
(function (root) {
  "use strict";

  const { reducedMotion } = root.View;
  const SVG_NS = "http://www.w3.org/2000/svg";

  function svgNode(name, attributes) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  class Wire {
    constructor(svg, className = "") {
      this.svg = svg;
      this.path = svgNode("path", { class: `wire ${className}`.trim() });
      this.from = { x: 0, y: 0 };
      this.to = { x: 0, y: 0 };
      this.frame = 0;
      svg.append(this.path);
    }

    get visible() {
      return this.svg.getClientRects().length > 0;
    }

    connect(from, to) {
      this.from = from;
      this.to = to;
      this.draw(0);
    }

    draw(offset) {
      const { from, to } = this;
      const middle = (from.x + to.x) / 2;
      this.path.setAttribute(
        "d",
        `M ${from.x} ${from.y} C ${middle} ${from.y + offset} ${middle} ${to.y + offset} ${to.x} ${to.y}`
      );
    }

    /** Damped oscillation: the string rings and settles in about 1.4 seconds. */
    pluck(amplitude = 28) {
      cancelAnimationFrame(this.frame);
      if (reducedMotion.matches || !this.visible) return;
      const start = performance.now();
      const step = now => {
        const t = Math.max(0, now - start) / 1000;
        if (t > 1.4) return this.draw(0);
        this.draw(amplitude * Math.exp(-3.6 * t) * Math.cos(2 * Math.PI * 6 * t));
        this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    }

    /** Send a dot along the wire. Resolves on arrival. */
    pulse(className, duration = 620) {
      if (reducedMotion.matches || !this.visible) return Promise.resolve();
      const dot = svgNode("g", { class: `pulse ${className}` });
      dot.append(svgNode("circle", { r: 12, opacity: 0.22 }), svgNode("circle", { r: 5 }));
      this.svg.append(dot);

      return new Promise(resolve => {
        const start = performance.now();
        const step = now => {
          const t = Math.min(1, Math.max(0, now - start) / duration);
          const eased = t * t * (3 - 2 * t);
          const point = this.path.getPointAtLength(this.path.getTotalLength() * eased);
          dot.setAttribute("transform", `translate(${point.x} ${point.y})`);
          if (t < 1) return requestAnimationFrame(step);
          dot.remove();
          resolve();
        };
        step(start);
      });
    }
  }

  /** Midpoint of one side of an element, in the coordinate space of an SVG overlay. */
  function sideOf(node, side, svg) {
    const box = node.getBoundingClientRect();
    const origin = svg.getBoundingClientRect();
    return {
      x: (side === "right" ? box.right : box.left) - origin.left,
      y: box.top + box.height / 2 - origin.top,
    };
  }

  root.Wire = Wire;
  root.Wire.sideOf = sideOf;
  root.Wire.svgNode = svgNode;
})(globalThis);
