// 渲染冒烟测试（不需要浏览器、不装依赖）
//
// 目的：在真实 DSH 里点开面板前，先把 client.js 的各个槽位组件跑一遍。
// 它能抓到：TDZ/未定义变量、undefined 当组件用、把对象直接渲染、空值访问等
// 会让面板「白屏」的错误。不覆盖副作用（useEffect 一律跳过）。
//
//   node tests/render.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8');

/* ---------------------------------------------------------------- 最小 React */

let hookIndex = 0;
let hookStore = [];
let componentName = '(unknown)';
const failures = [];

function resetHooks() {
  hookIndex = 0;
  hookStore = [];
}

class Component {
  constructor(props) {
    this.props = props ?? {};
    this.state = {};
  }
  setState(next, callback) {
    this.state = { ...this.state, ...(typeof next === 'function' ? next(this.state, this.props) : next) };
    if (callback) callback();
  }
  forceUpdate() {}
  render() {
    return null;
  }
}
Component.prototype.isReactComponent = {};

const React = {
  Component,
  PureComponent: Component,
  createElement(type, props, ...children) {
    return { type, props: { ...(props || {}), children: children.length === 1 ? children[0] : children } };
  },
  Fragment: 'Fragment',
  useState(initial) {
    const i = hookIndex++;
    if (!(i in hookStore)) hookStore[i] = typeof initial === 'function' ? initial() : initial;
    return [
      hookStore[i],
      (next) => {
        hookStore[i] = typeof next === 'function' ? next(hookStore[i]) : next;
      },
    ];
  },
  useReducer(reducer, initial) {
    const i = hookIndex++;
    if (!(i in hookStore)) hookStore[i] = typeof initial === 'function' ? initial() : initial;
    return [
      hookStore[i],
      (action) => {
        hookStore[i] = reducer(hookStore[i], action);
      },
    ];
  },
  useRef(initial) {
    const i = hookIndex++;
    if (!(i in hookStore)) hookStore[i] = { current: initial };
    return hookStore[i];
  },
  useEffect() {},
  useLayoutEffect() {},
  useInsertionEffect() {},
  useMemo(fn) {
    hookIndex += 1;
    return fn();
  },
  useCallback(fn) {
    hookIndex += 1;
    return fn;
  },
  useContext(ctx) {
    return ctx?._currentValue ?? undefined;
  },
  createContext(value) {
    return { _currentValue: value, Provider: 'Provider' };
  },
  memo(fn) {
    return fn;
  },
  forwardRef(fn) {
    return fn;
  },
  Children: { map: (kids, fn) => (Array.isArray(kids) ? kids.map(fn) : kids == null ? [] : [fn(kids)]) },
  isValidElement: (node) => Boolean(node && typeof node === 'object' && 'props' in node),
  useSyncExternalStore() {
    return undefined;
  },
  useId() {
    return 'id';
  },
  useTransition() {
    return [false, (fn) => fn()];
  },
};

/* ---------------------------------------------------------------- 最小 DOM */

function makeNode(tag = 'div') {
  const node = {
    tagName: String(tag).toUpperCase(),
    style: {},
    dataset: {},
    attributes: {},
    children: [],
    textContent: '',
    innerHTML: '',
    className: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((item) => item !== child);
      return child;
    },
    replaceChildren(...kids) {
      this.children = kids;
    },
    insertBefore(child) {
      this.children.unshift(child);
      return child;
    },
    setAttribute(key, value) {
      this.attributes[key] = value;
    },
    getAttribute(key) {
      return this.attributes[key] ?? null;
    },
    removeAttribute(key) {
      delete this.attributes[key];
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    focus() {},
    blur() {},
    scrollIntoView() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }),
  };
  return node;
}

const documentStub = {
  head: makeNode('head'),
  body: makeNode('body'),
  documentElement: makeNode('html'),
  createElement: (tag) => makeNode(tag),
  createTextNode: (text) => ({ textContent: text }),
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  addEventListener() {},
  removeEventListener() {},
  activeElement: null,
};

const windowStub = {
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  setTimeout: (fn) => 0,
  clearTimeout() {},
  setInterval: () => 0,
  clearInterval() {},
  requestAnimationFrame: (fn) => 0,
  cancelAnimationFrame() {},
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  devicePixelRatio: 2,
  innerWidth: 1440,
  innerHeight: 900,
  location: { hash: '', pathname: '/', search: '' },
};

globalThis.window = windowStub;
globalThis.document = documentStub;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { clipboard: { writeText: async () => {} }, platform: 'MacIntel', userAgent: 'node' },
});
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.IntersectionObserver = globalThis.ResizeObserver;
globalThis.MutationObserver = globalThis.ResizeObserver;
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '' });

/* ---------------------------------------------------------------- 加载客户端 */

let module_ = null;
windowStub.__ModuleLoader__ = {
  load(definition) {
    module_ = definition.factory((name) => {
      if (name === 'react') return React;
      if (name === 'react-dom') throw new Error('no react-dom in harness');
      throw new Error(`unexpected module: ${name}`);
    });
  },
};

// eslint-disable-next-line no-new-func
new Function('window', 'document', source)(windowStub, documentStub);

if (!module_ || typeof module_.apply !== 'function') {
  console.error('client.js 没有导出 apply()');
  process.exit(1);
}

/* ---------------------------------------------------------------- 槽位与渲染 */

const registered = new Map();
const tabsStub = {
  registry: new Map(),
  get(kind) {
    return this.registry.get(kind);
  },
  register(definition) {
    this.registry.set(definition.kind, definition);
    return () => this.registry.delete(definition.kind);
  },
};
const triggersStub = { registerSource: () => () => {} };
const ctx = {
  effect() {},
  get(name) {
    if (name === 'sidebarRightTabs') return tabsStub;
    if (name === 'inputTriggers') return triggersStub;
    return undefined;
  },
  slots: {
    inject(_name, fn) {
      fn();
    },
    register(definition, component) {
      const label = definition.key || definition.id || definition.name;
      registered.set(`${definition.name}:${label}`, component);
      return definition;
    },
  },
};

module_.apply(ctx);

function describeType(node) {
  const type = node?.type;
  if (typeof type === 'function') return type.name || 'anonymous';
  if (typeof type === 'string') return `<${type}>`;
  return String(type);
}

function renderNode(node, depth = 0, seen = new Set()) {
  if (node == null || node === false || node === true) return;
  if (typeof node === 'string' || typeof node === 'number') return;
  if (Array.isArray(node)) {
    for (const child of node) renderNode(child, depth, seen);
    return;
  }
  if (typeof node !== 'object') return;

  const { type, props } = node;
  if (typeof type === 'function' && type.prototype?.isReactComponent) {
    const name = type.name || 'anonymous';
    const previous = componentName;
    componentName = name;
    resetHooks();
    let output;
    try {
      const instance = new type(props || {});
      instance.props = props || {};
      output = instance.render();
    } catch (error) {
      failures.push({ name, error });
      componentName = previous;
      return;
    }
    componentName = previous;
    renderNode(output, depth + 1, seen);
    return;
  }

  if (typeof type === 'function') {
    const name = type.name || 'anonymous';
    const previous = componentName;
    componentName = name;
    if (process.env.KB_DEBUG) console.error('render', name);
    resetHooks();
    let output;
    try {
      output = type(props || {});
    } catch (error) {
      failures.push({ name, error });
      componentName = previous;
      return;
    }
    componentName = previous;
    renderNode(output, depth + 1, seen);
    return;
  }
  if (depth > 60) return;
  const kids = props?.children;
  if (kids !== undefined) renderNode(kids, depth + 1, seen);
}

const targets = [];
for (const [key, component] of registered) {
  targets.push({ key, component });
}

// 主面板优先：它白屏就是用户看到的白板
const missing = [];
const SLOT_PROPS = {
  main: {},
  'sidebar.panellist': {},
  'conversation.chat.assistant-actions': { sessionId: 's1', messageId: 'm1', message: { role: 'assistant', content: 'hi' } },
  'shell.overlay': {},
};

function propsForSlot(key) {
  if (SLOT_PROPS[key]) return SLOT_PROPS[key];
  if (key.startsWith('sidebar.right.pane.tab')) return { resourceAddress: 'kb://kb-5e4d6374/README.md' };
  return {};
}

for (const target of targets) {
  const previous = componentName;
  componentName = target.key;
  resetHooks();
  let tree;
  try {
    tree = target.component(propsForSlot(target.key));
  } catch (error) {
    failures.push({ name: `slot:${target.key}`, error });
    componentName = previous;
    continue;
  }
  renderNode(tree);
  componentName = previous;
  if (tree === undefined || tree === null) missing.push(target.key);
}

if (failures.length) {
  console.error(`\n渲染失败 ${failures.length} 处：`);
  for (const failure of failures) {
    console.error(`\n  ✗ ${failure.name}`);
    console.error(`    ${String(failure.error?.stack || failure.error).split('\n').slice(0, 3).join('\n    ')}`);
  }
  process.exit(1);
}

if (missing.length) {
  console.error(`\n以下槽位返回了空树：${missing.join(', ')}`);
  process.exit(1);
}

console.log(`渲染冒烟通过：${targets.length} 个槽位组件（${[...registered.keys()].join(', ')}）`);
