// node_modules/@lezer/common/dist/index.js
var DefaultBufferLength = 1024;
var nextPropID = 0;
var Range = class {
  constructor(from, to) {
    this.from = from;
    this.to = to;
  }
};
var NodeProp = class {
  /**
  Create a new node prop type.
  */
  constructor(config = {}) {
    this.id = nextPropID++;
    this.perNode = !!config.perNode;
    this.deserialize = config.deserialize || (() => {
      throw new Error("This node type doesn't define a deserialize function");
    });
    this.combine = config.combine || null;
  }
  /**
  This is meant to be used with
  [`NodeSet.extend`](#common.NodeSet.extend) or
  [`LRParser.configure`](#lr.ParserConfig.props) to compute
  prop values for each node type in the set. Takes a [match
  object](#common.NodeType^match) or function that returns undefined
  if the node type doesn't get this prop, and the prop's value if
  it does.
  */
  add(match) {
    if (this.perNode)
      throw new RangeError("Can't add per-node props to node types");
    if (typeof match != "function")
      match = NodeType.match(match);
    return (type) => {
      let result = match(type);
      return result === void 0 ? null : [this, result];
    };
  }
};
NodeProp.closedBy = new NodeProp({ deserialize: (str) => str.split(" ") });
NodeProp.openedBy = new NodeProp({ deserialize: (str) => str.split(" ") });
NodeProp.group = new NodeProp({ deserialize: (str) => str.split(" ") });
NodeProp.isolate = new NodeProp({ deserialize: (value) => {
  if (value && value != "rtl" && value != "ltr" && value != "auto")
    throw new RangeError("Invalid value for isolate: " + value);
  return value || "auto";
} });
NodeProp.contextHash = new NodeProp({ perNode: true });
NodeProp.lookAhead = new NodeProp({ perNode: true });
NodeProp.mounted = new NodeProp({ perNode: true });
var MountedTree = class {
  constructor(tree, overlay, parser2, bracketed = false) {
    this.tree = tree;
    this.overlay = overlay;
    this.parser = parser2;
    this.bracketed = bracketed;
  }
  /**
  @internal
  */
  static get(tree) {
    return tree && tree.props && tree.props[NodeProp.mounted.id];
  }
};
var noProps = /* @__PURE__ */ Object.create(null);
var NodeType = class _NodeType {
  /**
  @internal
  */
  constructor(name2, props, id, flags = 0) {
    this.name = name2;
    this.props = props;
    this.id = id;
    this.flags = flags;
  }
  /**
  Define a node type.
  */
  static define(spec) {
    let props = spec.props && spec.props.length ? /* @__PURE__ */ Object.create(null) : noProps;
    let flags = (spec.top ? 1 : 0) | (spec.skipped ? 2 : 0) | (spec.error ? 4 : 0) | (spec.name == null ? 8 : 0);
    let type = new _NodeType(spec.name || "", props, spec.id, flags);
    if (spec.props)
      for (let src of spec.props) {
        if (!Array.isArray(src))
          src = src(type);
        if (src) {
          if (src[0].perNode)
            throw new RangeError("Can't store a per-node prop on a node type");
          props[src[0].id] = src[1];
        }
      }
    return type;
  }
  /**
  Retrieves a node prop for this type. Will return `undefined` if
  the prop isn't present on this node.
  */
  prop(prop) {
    return this.props[prop.id];
  }
  /**
  True when this is the top node of a grammar.
  */
  get isTop() {
    return (this.flags & 1) > 0;
  }
  /**
  True when this node is produced by a skip rule.
  */
  get isSkipped() {
    return (this.flags & 2) > 0;
  }
  /**
  Indicates whether this is an error node.
  */
  get isError() {
    return (this.flags & 4) > 0;
  }
  /**
  When true, this node type doesn't correspond to a user-declared
  named node, for example because it is used to cache repetition.
  */
  get isAnonymous() {
    return (this.flags & 8) > 0;
  }
  /**
  Returns true when this node's name or one of its
  [groups](#common.NodeProp^group) matches the given string.
  */
  is(name2) {
    if (typeof name2 == "string") {
      if (this.name == name2)
        return true;
      let group = this.prop(NodeProp.group);
      return group ? group.indexOf(name2) > -1 : false;
    }
    return this.id == name2;
  }
  /**
  Create a function from node types to arbitrary values by
  specifying an object whose property names are node or
  [group](#common.NodeProp^group) names. Often useful with
  [`NodeProp.add`](#common.NodeProp.add). You can put multiple
  names, separated by spaces, in a single property name to map
  multiple node names to a single value.
  */
  static match(map) {
    let direct = /* @__PURE__ */ Object.create(null);
    for (let prop in map)
      for (let name2 of prop.split(" "))
        direct[name2] = map[prop];
    return (node) => {
      for (let groups = node.prop(NodeProp.group), i = -1; i < (groups ? groups.length : 0); i++) {
        let found = direct[i < 0 ? node.name : groups[i]];
        if (found)
          return found;
      }
    };
  }
};
NodeType.none = new NodeType(
  "",
  /* @__PURE__ */ Object.create(null),
  0,
  8
  /* NodeFlag.Anonymous */
);
var NodeSet = class _NodeSet {
  /**
  Create a set with the given types. The `id` property of each
  type should correspond to its position within the array.
  */
  constructor(types) {
    this.types = types;
    for (let i = 0; i < types.length; i++)
      if (types[i].id != i)
        throw new RangeError("Node type ids should correspond to array positions when creating a node set");
  }
  /**
  Create a copy of this set with some node properties added. The
  arguments to this method can be created with
  [`NodeProp.add`](#common.NodeProp.add).
  */
  extend(...props) {
    let newTypes = [];
    for (let type of this.types) {
      let newProps = null;
      for (let source of props) {
        let add = source(type);
        if (add) {
          if (!newProps)
            newProps = Object.assign({}, type.props);
          let value = add[1], prop = add[0];
          if (prop.combine && prop.id in newProps)
            value = prop.combine(newProps[prop.id], value);
          newProps[prop.id] = value;
        }
      }
      newTypes.push(newProps ? new NodeType(type.name, newProps, type.id, type.flags) : type);
    }
    return new _NodeSet(newTypes);
  }
};
var CachedNode = /* @__PURE__ */ new WeakMap();
var CachedInnerNode = /* @__PURE__ */ new WeakMap();
var IterMode;
(function(IterMode2) {
  IterMode2[IterMode2["ExcludeBuffers"] = 1] = "ExcludeBuffers";
  IterMode2[IterMode2["IncludeAnonymous"] = 2] = "IncludeAnonymous";
  IterMode2[IterMode2["IgnoreMounts"] = 4] = "IgnoreMounts";
  IterMode2[IterMode2["IgnoreOverlays"] = 8] = "IgnoreOverlays";
  IterMode2[IterMode2["EnterBracketed"] = 16] = "EnterBracketed";
})(IterMode || (IterMode = {}));
var Tree = class _Tree {
  /**
  Construct a new tree. See also [`Tree.build`](#common.Tree^build).
  */
  constructor(type, children, positions, length, props) {
    this.type = type;
    this.children = children;
    this.positions = positions;
    this.length = length;
    this.props = null;
    if (props && props.length) {
      this.props = /* @__PURE__ */ Object.create(null);
      for (let [prop, value] of props)
        this.props[typeof prop == "number" ? prop : prop.id] = value;
    }
  }
  /**
  @internal
  */
  toString() {
    let mounted = MountedTree.get(this);
    if (mounted && !mounted.overlay)
      return mounted.tree.toString();
    let children = "";
    for (let ch of this.children) {
      let str = ch.toString();
      if (str) {
        if (children)
          children += ",";
        children += str;
      }
    }
    return !this.type.name ? children : (/\W/.test(this.type.name) && !this.type.isError ? JSON.stringify(this.type.name) : this.type.name) + (children.length ? "(" + children + ")" : "");
  }
  /**
  Get a [tree cursor](#common.TreeCursor) positioned at the top of
  the tree. Mode can be used to [control](#common.IterMode) which
  nodes the cursor visits.
  */
  cursor(mode = 0) {
    return new TreeCursor(this.topNode, mode);
  }
  /**
  Get a [tree cursor](#common.TreeCursor) pointing into this tree
  at the given position and side (see
  [`moveTo`](#common.TreeCursor.moveTo).
  */
  cursorAt(pos, side = 0, mode = 0) {
    let scope = CachedNode.get(this) || this.topNode;
    let cursor = new TreeCursor(scope);
    cursor.moveTo(pos, side);
    CachedNode.set(this, cursor._tree);
    return cursor;
  }
  /**
  Get a [syntax node](#common.SyntaxNode) object for the top of the
  tree.
  */
  get topNode() {
    return new TreeNode(this, 0, 0, null);
  }
  /**
  Get the [syntax node](#common.SyntaxNode) at the given position.
  If `side` is -1, this will move into nodes that end at the
  position. If 1, it'll move into nodes that start at the
  position. With 0, it'll only enter nodes that cover the position
  from both sides.
  
  Note that this will not enter
  [overlays](#common.MountedTree.overlay), and you often want
  [`resolveInner`](#common.Tree.resolveInner) instead.
  */
  resolve(pos, side = 0) {
    let node = resolveNode(CachedNode.get(this) || this.topNode, pos, side, false);
    CachedNode.set(this, node);
    return node;
  }
  /**
  Like [`resolve`](#common.Tree.resolve), but will enter
  [overlaid](#common.MountedTree.overlay) nodes, producing a syntax node
  pointing into the innermost overlaid tree at the given position
  (with parent links going through all parent structure, including
  the host trees).
  */
  resolveInner(pos, side = 0) {
    let node = resolveNode(CachedInnerNode.get(this) || this.topNode, pos, side, true);
    CachedInnerNode.set(this, node);
    return node;
  }
  /**
  In some situations, it can be useful to iterate through all
  nodes around a position, including those in overlays that don't
  directly cover the position. This method gives you an iterator
  that will produce all nodes, from small to big, around the given
  position.
  */
  resolveStack(pos, side = 0) {
    return stackIterator(this, pos, side);
  }
  /**
  Iterate over the tree and its children, calling `enter` for any
  node that touches the `from`/`to` region (if given) before
  running over such a node's children, and `leave` (if given) when
  leaving the node. When `enter` returns `false`, that node will
  not have its children iterated over (or `leave` called).
  */
  iterate(spec) {
    let { enter, leave, from = 0, to = this.length } = spec;
    let mode = spec.mode || 0, anon = (mode & IterMode.IncludeAnonymous) > 0;
    for (let c = this.cursor(mode | IterMode.IncludeAnonymous); ; ) {
      let entered = false;
      if (c.from <= to && c.to >= from && (!anon && c.type.isAnonymous || enter(c) !== false)) {
        if (c.firstChild())
          continue;
        entered = true;
      }
      for (; ; ) {
        if (entered && leave && (anon || !c.type.isAnonymous))
          leave(c);
        if (c.nextSibling())
          break;
        if (!c.parent())
          return;
        entered = true;
      }
    }
  }
  /**
  Get the value of the given [node prop](#common.NodeProp) for this
  node. Works with both per-node and per-type props.
  */
  prop(prop) {
    return !prop.perNode ? this.type.prop(prop) : this.props ? this.props[prop.id] : void 0;
  }
  /**
  Returns the node's [per-node props](#common.NodeProp.perNode) in a
  format that can be passed to the [`Tree`](#common.Tree)
  constructor.
  */
  get propValues() {
    let result = [];
    if (this.props)
      for (let id in this.props)
        result.push([+id, this.props[id]]);
    return result;
  }
  /**
  Balance the direct children of this tree, producing a copy of
  which may have children grouped into subtrees with type
  [`NodeType.none`](#common.NodeType^none).
  */
  balance(config = {}) {
    return this.children.length <= 8 ? this : balanceRange(NodeType.none, this.children, this.positions, 0, this.children.length, 0, this.length, (children, positions, length) => new _Tree(this.type, children, positions, length, this.propValues), config.makeTree || ((children, positions, length) => new _Tree(NodeType.none, children, positions, length)));
  }
  /**
  Build a tree from a postfix-ordered buffer of node information,
  or a cursor over such a buffer.
  */
  static build(data) {
    return buildTree(data);
  }
};
Tree.empty = new Tree(NodeType.none, [], [], 0);
var FlatBufferCursor = class _FlatBufferCursor {
  constructor(buffer, index) {
    this.buffer = buffer;
    this.index = index;
  }
  get id() {
    return this.buffer[this.index - 4];
  }
  get start() {
    return this.buffer[this.index - 3];
  }
  get end() {
    return this.buffer[this.index - 2];
  }
  get size() {
    return this.buffer[this.index - 1];
  }
  get pos() {
    return this.index;
  }
  next() {
    this.index -= 4;
  }
  fork() {
    return new _FlatBufferCursor(this.buffer, this.index);
  }
};
var TreeBuffer = class _TreeBuffer {
  /**
  Create a tree buffer.
  */
  constructor(buffer, length, set) {
    this.buffer = buffer;
    this.length = length;
    this.set = set;
  }
  /**
  @internal
  */
  get type() {
    return NodeType.none;
  }
  /**
  @internal
  */
  toString() {
    let result = [];
    for (let index = 0; index < this.buffer.length; ) {
      result.push(this.childString(index));
      index = this.buffer[index + 3];
    }
    return result.join(",");
  }
  /**
  @internal
  */
  childString(index) {
    let id = this.buffer[index], endIndex = this.buffer[index + 3];
    let type = this.set.types[id], result = type.name;
    if (/\W/.test(result) && !type.isError)
      result = JSON.stringify(result);
    index += 4;
    if (endIndex == index)
      return result;
    let children = [];
    while (index < endIndex) {
      children.push(this.childString(index));
      index = this.buffer[index + 3];
    }
    return result + "(" + children.join(",") + ")";
  }
  /**
  @internal
  */
  findChild(startIndex, endIndex, dir, pos, side) {
    let { buffer } = this, pick = -1;
    for (let i = startIndex; i != endIndex; i = buffer[i + 3]) {
      if (checkSide(side, pos, buffer[i + 1], buffer[i + 2])) {
        pick = i;
        if (dir > 0)
          break;
      }
    }
    return pick;
  }
  /**
  @internal
  */
  slice(startI, endI, from) {
    let b = this.buffer;
    let copy = new Uint16Array(endI - startI), len = 0;
    for (let i = startI, j = 0; i < endI; ) {
      copy[j++] = b[i++];
      copy[j++] = b[i++] - from;
      let to = copy[j++] = b[i++] - from;
      copy[j++] = b[i++] - startI;
      len = Math.max(len, to);
    }
    return new _TreeBuffer(copy, len, this.set);
  }
};
function checkSide(side, pos, from, to) {
  switch (side) {
    case -2:
      return from < pos;
    case -1:
      return to >= pos && from < pos;
    case 0:
      return from < pos && to > pos;
    case 1:
      return from <= pos && to > pos;
    case 2:
      return to > pos;
    case 4:
      return true;
  }
}
function resolveNode(node, pos, side, overlays) {
  var _a;
  while (node.from == node.to || (side < 1 ? node.from >= pos : node.from > pos) || (side > -1 ? node.to <= pos : node.to < pos)) {
    let parent = !overlays && node instanceof TreeNode && node.index < 0 ? null : node.parent;
    if (!parent)
      return node;
    node = parent;
  }
  let mode = overlays ? 0 : IterMode.IgnoreOverlays;
  if (overlays)
    for (let scan = node, parent = scan.parent; parent; scan = parent, parent = scan.parent) {
      if (scan instanceof TreeNode && scan.index < 0 && ((_a = parent.enter(pos, side, mode)) === null || _a === void 0 ? void 0 : _a.from) != scan.from)
        node = parent;
    }
  for (; ; ) {
    let inner = node.enter(pos, side, mode);
    if (!inner)
      return node;
    node = inner;
  }
}
var BaseNode = class {
  cursor(mode = 0) {
    return new TreeCursor(this, mode);
  }
  getChild(type, before = null, after = null) {
    let r = getChildren(this, type, before, after);
    return r.length ? r[0] : null;
  }
  getChildren(type, before = null, after = null) {
    return getChildren(this, type, before, after);
  }
  resolve(pos, side = 0) {
    return resolveNode(this, pos, side, false);
  }
  resolveInner(pos, side = 0) {
    return resolveNode(this, pos, side, true);
  }
  matchContext(context) {
    return matchNodeContext(this.parent, context);
  }
  enterUnfinishedNodesBefore(pos) {
    let scan = this.childBefore(pos), node = this;
    while (scan) {
      let last = scan.lastChild;
      if (!last || last.to != scan.to)
        break;
      if (last.type.isError && last.from == last.to) {
        node = scan;
        scan = last.prevSibling;
      } else {
        scan = last;
      }
    }
    return node;
  }
  get node() {
    return this;
  }
  get next() {
    return this.parent;
  }
};
var TreeNode = class _TreeNode extends BaseNode {
  constructor(_tree, from, index, _parent) {
    super();
    this._tree = _tree;
    this.from = from;
    this.index = index;
    this._parent = _parent;
  }
  get type() {
    return this._tree.type;
  }
  get name() {
    return this._tree.type.name;
  }
  get to() {
    return this.from + this._tree.length;
  }
  nextChild(i, dir, pos, side, mode = 0) {
    for (let parent = this; ; ) {
      for (let { children, positions } = parent._tree, e = dir > 0 ? children.length : -1; i != e; i += dir) {
        let next = children[i], start = positions[i] + parent.from, mounted;
        if (!(mode & IterMode.EnterBracketed && next instanceof Tree && (mounted = MountedTree.get(next)) && !mounted.overlay && mounted.bracketed && pos >= start && pos <= start + next.length) && !checkSide(side, pos, start, start + next.length))
          continue;
        if (next instanceof TreeBuffer) {
          if (mode & IterMode.ExcludeBuffers)
            continue;
          let index = next.findChild(0, next.buffer.length, dir, pos - start, side);
          if (index > -1)
            return new BufferNode(new BufferContext(parent, next, i, start), null, index);
        } else if (mode & IterMode.IncludeAnonymous || (!next.type.isAnonymous || hasChild(next))) {
          let mounted2;
          if (!(mode & IterMode.IgnoreMounts) && (mounted2 = MountedTree.get(next)) && !mounted2.overlay)
            return new _TreeNode(mounted2.tree, start, i, parent);
          let inner = new _TreeNode(next, start, i, parent);
          return mode & IterMode.IncludeAnonymous || !inner.type.isAnonymous ? inner : inner.nextChild(dir < 0 ? next.children.length - 1 : 0, dir, pos, side, mode);
        }
      }
      if (mode & IterMode.IncludeAnonymous || !parent.type.isAnonymous)
        return null;
      if (parent.index >= 0)
        i = parent.index + dir;
      else
        i = dir < 0 ? -1 : parent._parent._tree.children.length;
      parent = parent._parent;
      if (!parent)
        return null;
    }
  }
  get firstChild() {
    return this.nextChild(
      0,
      1,
      0,
      4
      /* Side.DontCare */
    );
  }
  get lastChild() {
    return this.nextChild(
      this._tree.children.length - 1,
      -1,
      0,
      4
      /* Side.DontCare */
    );
  }
  childAfter(pos) {
    return this.nextChild(
      0,
      1,
      pos,
      2
      /* Side.After */
    );
  }
  childBefore(pos) {
    return this.nextChild(
      this._tree.children.length - 1,
      -1,
      pos,
      -2
      /* Side.Before */
    );
  }
  prop(prop) {
    return this._tree.prop(prop);
  }
  enter(pos, side, mode = 0) {
    let mounted;
    if (!(mode & IterMode.IgnoreOverlays) && (mounted = MountedTree.get(this._tree)) && mounted.overlay) {
      let rPos = pos - this.from, enterBracketed = mode & IterMode.EnterBracketed && mounted.bracketed;
      for (let { from, to } of mounted.overlay) {
        if ((side > 0 || enterBracketed ? from <= rPos : from < rPos) && (side < 0 || enterBracketed ? to >= rPos : to > rPos))
          return new _TreeNode(mounted.tree, mounted.overlay[0].from + this.from, -1, this);
      }
    }
    return this.nextChild(0, 1, pos, side, mode);
  }
  nextSignificantParent() {
    let val = this;
    while (val.type.isAnonymous && val._parent)
      val = val._parent;
    return val;
  }
  get parent() {
    return this._parent ? this._parent.nextSignificantParent() : null;
  }
  get nextSibling() {
    return this._parent && this.index >= 0 ? this._parent.nextChild(
      this.index + 1,
      1,
      0,
      4
      /* Side.DontCare */
    ) : null;
  }
  get prevSibling() {
    return this._parent && this.index >= 0 ? this._parent.nextChild(
      this.index - 1,
      -1,
      0,
      4
      /* Side.DontCare */
    ) : null;
  }
  get tree() {
    return this._tree;
  }
  toTree() {
    return this._tree;
  }
  /**
  @internal
  */
  toString() {
    return this._tree.toString();
  }
};
function getChildren(node, type, before, after) {
  let cur = node.cursor(), result = [];
  if (!cur.firstChild())
    return result;
  if (before != null)
    for (let found = false; !found; ) {
      found = cur.type.is(before);
      if (!cur.nextSibling())
        return result;
    }
  for (; ; ) {
    if (after != null && cur.type.is(after))
      return result;
    if (cur.type.is(type))
      result.push(cur.node);
    if (!cur.nextSibling())
      return after == null ? result : [];
  }
}
function matchNodeContext(node, context, i = context.length - 1) {
  for (let p = node; i >= 0; p = p.parent) {
    if (!p)
      return false;
    if (!p.type.isAnonymous) {
      if (context[i] && context[i] != p.name)
        return false;
      i--;
    }
  }
  return true;
}
var BufferContext = class {
  constructor(parent, buffer, index, start) {
    this.parent = parent;
    this.buffer = buffer;
    this.index = index;
    this.start = start;
  }
};
var BufferNode = class _BufferNode extends BaseNode {
  get name() {
    return this.type.name;
  }
  get from() {
    return this.context.start + this.context.buffer.buffer[this.index + 1];
  }
  get to() {
    return this.context.start + this.context.buffer.buffer[this.index + 2];
  }
  constructor(context, _parent, index) {
    super();
    this.context = context;
    this._parent = _parent;
    this.index = index;
    this.type = context.buffer.set.types[context.buffer.buffer[index]];
  }
  child(dir, pos, side) {
    let { buffer } = this.context;
    let index = buffer.findChild(this.index + 4, buffer.buffer[this.index + 3], dir, pos - this.context.start, side);
    return index < 0 ? null : new _BufferNode(this.context, this, index);
  }
  get firstChild() {
    return this.child(
      1,
      0,
      4
      /* Side.DontCare */
    );
  }
  get lastChild() {
    return this.child(
      -1,
      0,
      4
      /* Side.DontCare */
    );
  }
  childAfter(pos) {
    return this.child(
      1,
      pos,
      2
      /* Side.After */
    );
  }
  childBefore(pos) {
    return this.child(
      -1,
      pos,
      -2
      /* Side.Before */
    );
  }
  prop(prop) {
    return this.type.prop(prop);
  }
  enter(pos, side, mode = 0) {
    if (mode & IterMode.ExcludeBuffers)
      return null;
    let { buffer } = this.context;
    let index = buffer.findChild(this.index + 4, buffer.buffer[this.index + 3], side > 0 ? 1 : -1, pos - this.context.start, side);
    return index < 0 ? null : new _BufferNode(this.context, this, index);
  }
  get parent() {
    return this._parent || this.context.parent.nextSignificantParent();
  }
  externalSibling(dir) {
    return this._parent ? null : this.context.parent.nextChild(
      this.context.index + dir,
      dir,
      0,
      4
      /* Side.DontCare */
    );
  }
  get nextSibling() {
    let { buffer } = this.context;
    let after = buffer.buffer[this.index + 3];
    if (after < (this._parent ? buffer.buffer[this._parent.index + 3] : buffer.buffer.length))
      return new _BufferNode(this.context, this._parent, after);
    return this.externalSibling(1);
  }
  get prevSibling() {
    let { buffer } = this.context;
    let parentStart = this._parent ? this._parent.index + 4 : 0;
    if (this.index == parentStart)
      return this.externalSibling(-1);
    return new _BufferNode(this.context, this._parent, buffer.findChild(
      parentStart,
      this.index,
      -1,
      0,
      4
      /* Side.DontCare */
    ));
  }
  get tree() {
    return null;
  }
  toTree() {
    let children = [], positions = [];
    let { buffer } = this.context;
    let startI = this.index + 4, endI = buffer.buffer[this.index + 3];
    if (endI > startI) {
      let from = buffer.buffer[this.index + 1];
      children.push(buffer.slice(startI, endI, from));
      positions.push(0);
    }
    return new Tree(this.type, children, positions, this.to - this.from);
  }
  /**
  @internal
  */
  toString() {
    return this.context.buffer.childString(this.index);
  }
};
function iterStack(heads) {
  if (!heads.length)
    return null;
  let pick = 0, picked = heads[0];
  for (let i = 1; i < heads.length; i++) {
    let node = heads[i];
    if (node.from > picked.from || node.to < picked.to) {
      picked = node;
      pick = i;
    }
  }
  let next = picked instanceof TreeNode && picked.index < 0 ? null : picked.parent;
  let newHeads = heads.slice();
  if (next)
    newHeads[pick] = next;
  else
    newHeads.splice(pick, 1);
  return new StackIterator(newHeads, picked);
}
var StackIterator = class {
  constructor(heads, node) {
    this.heads = heads;
    this.node = node;
  }
  get next() {
    return iterStack(this.heads);
  }
};
function stackIterator(tree, pos, side) {
  let inner = tree.resolveInner(pos, side), layers = null;
  for (let scan = inner instanceof TreeNode ? inner : inner.context.parent; scan; scan = scan.parent) {
    if (scan.index < 0) {
      let parent = scan.parent;
      (layers || (layers = [inner])).push(parent.resolve(pos, side));
      scan = parent;
    } else {
      let mount = MountedTree.get(scan.tree);
      if (mount && mount.overlay && mount.overlay[0].from <= pos && mount.overlay[mount.overlay.length - 1].to >= pos) {
        let root = new TreeNode(mount.tree, mount.overlay[0].from + scan.from, -1, scan);
        (layers || (layers = [inner])).push(resolveNode(root, pos, side, false));
      }
    }
  }
  return layers ? iterStack(layers) : inner;
}
var TreeCursor = class {
  /**
  Shorthand for `.type.name`.
  */
  get name() {
    return this.type.name;
  }
  /**
  @internal
  */
  constructor(node, mode = 0) {
    this.buffer = null;
    this.stack = [];
    this.index = 0;
    this.bufferNode = null;
    this.mode = mode & ~IterMode.EnterBracketed;
    if (node instanceof TreeNode) {
      this.yieldNode(node);
    } else {
      this._tree = node.context.parent;
      this.buffer = node.context;
      for (let n = node._parent; n; n = n._parent)
        this.stack.unshift(n.index);
      this.bufferNode = node;
      this.yieldBuf(node.index);
    }
  }
  yieldNode(node) {
    if (!node)
      return false;
    this._tree = node;
    this.type = node.type;
    this.from = node.from;
    this.to = node.to;
    return true;
  }
  yieldBuf(index, type) {
    this.index = index;
    let { start, buffer } = this.buffer;
    this.type = type || buffer.set.types[buffer.buffer[index]];
    this.from = start + buffer.buffer[index + 1];
    this.to = start + buffer.buffer[index + 2];
    return true;
  }
  /**
  @internal
  */
  yield(node) {
    if (!node)
      return false;
    if (node instanceof TreeNode) {
      this.buffer = null;
      return this.yieldNode(node);
    }
    this.buffer = node.context;
    return this.yieldBuf(node.index, node.type);
  }
  /**
  @internal
  */
  toString() {
    return this.buffer ? this.buffer.buffer.childString(this.index) : this._tree.toString();
  }
  /**
  @internal
  */
  enterChild(dir, pos, side) {
    if (!this.buffer)
      return this.yield(this._tree.nextChild(dir < 0 ? this._tree._tree.children.length - 1 : 0, dir, pos, side, this.mode));
    let { buffer } = this.buffer;
    let index = buffer.findChild(this.index + 4, buffer.buffer[this.index + 3], dir, pos - this.buffer.start, side);
    if (index < 0)
      return false;
    this.stack.push(this.index);
    return this.yieldBuf(index);
  }
  /**
  Move the cursor to this node's first child. When this returns
  false, the node has no child, and the cursor has not been moved.
  */
  firstChild() {
    return this.enterChild(
      1,
      0,
      4
      /* Side.DontCare */
    );
  }
  /**
  Move the cursor to this node's last child.
  */
  lastChild() {
    return this.enterChild(
      -1,
      0,
      4
      /* Side.DontCare */
    );
  }
  /**
  Move the cursor to the first child that ends after `pos`.
  */
  childAfter(pos) {
    return this.enterChild(
      1,
      pos,
      2
      /* Side.After */
    );
  }
  /**
  Move to the last child that starts before `pos`.
  */
  childBefore(pos) {
    return this.enterChild(
      -1,
      pos,
      -2
      /* Side.Before */
    );
  }
  /**
  Move the cursor to the child around `pos`. If side is -1 the
  child may end at that position, when 1 it may start there. This
  will also enter [overlaid](#common.MountedTree.overlay)
  [mounted](#common.NodeProp^mounted) trees unless `overlays` is
  set to false.
  */
  enter(pos, side, mode = this.mode) {
    if (!this.buffer)
      return this.yield(this._tree.enter(pos, side, mode));
    return mode & IterMode.ExcludeBuffers ? false : this.enterChild(1, pos, side);
  }
  /**
  Move to the node's parent node, if this isn't the top node.
  */
  parent() {
    if (!this.buffer)
      return this.yieldNode(this.mode & IterMode.IncludeAnonymous ? this._tree._parent : this._tree.parent);
    if (this.stack.length)
      return this.yieldBuf(this.stack.pop());
    let parent = this.mode & IterMode.IncludeAnonymous ? this.buffer.parent : this.buffer.parent.nextSignificantParent();
    this.buffer = null;
    return this.yieldNode(parent);
  }
  /**
  @internal
  */
  sibling(dir) {
    if (!this.buffer)
      return !this._tree._parent ? false : this.yield(this._tree.index < 0 ? null : this._tree._parent.nextChild(this._tree.index + dir, dir, 0, 4, this.mode));
    let { buffer } = this.buffer, d = this.stack.length - 1;
    if (dir < 0) {
      let parentStart = d < 0 ? 0 : this.stack[d] + 4;
      if (this.index != parentStart)
        return this.yieldBuf(buffer.findChild(
          parentStart,
          this.index,
          -1,
          0,
          4
          /* Side.DontCare */
        ));
    } else {
      let after = buffer.buffer[this.index + 3];
      if (after < (d < 0 ? buffer.buffer.length : buffer.buffer[this.stack[d] + 3]))
        return this.yieldBuf(after);
    }
    return d < 0 ? this.yield(this.buffer.parent.nextChild(this.buffer.index + dir, dir, 0, 4, this.mode)) : false;
  }
  /**
  Move to this node's next sibling, if any.
  */
  nextSibling() {
    return this.sibling(1);
  }
  /**
  Move to this node's previous sibling, if any.
  */
  prevSibling() {
    return this.sibling(-1);
  }
  atLastNode(dir) {
    let index, parent, { buffer } = this;
    if (buffer) {
      if (dir > 0) {
        if (this.index < buffer.buffer.buffer.length)
          return false;
      } else {
        for (let i = 0; i < this.index; i++)
          if (buffer.buffer.buffer[i + 3] < this.index)
            return false;
      }
      ({ index, parent } = buffer);
    } else {
      ({ index, _parent: parent } = this._tree);
    }
    for (; parent; { index, _parent: parent } = parent) {
      if (index > -1)
        for (let i = index + dir, e = dir < 0 ? -1 : parent._tree.children.length; i != e; i += dir) {
          let child = parent._tree.children[i];
          if (this.mode & IterMode.IncludeAnonymous || child instanceof TreeBuffer || !child.type.isAnonymous || hasChild(child))
            return false;
        }
    }
    return true;
  }
  move(dir, enter) {
    if (enter && this.enterChild(
      dir,
      0,
      4
      /* Side.DontCare */
    ))
      return true;
    for (; ; ) {
      if (this.sibling(dir))
        return true;
      if (this.atLastNode(dir) || !this.parent())
        return false;
    }
  }
  /**
  Move to the next node in a
  [pre-order](https://en.wikipedia.org/wiki/Tree_traversal#Pre-order,_NLR)
  traversal, going from a node to its first child or, if the
  current node is empty or `enter` is false, its next sibling or
  the next sibling of the first parent node that has one.
  */
  next(enter = true) {
    return this.move(1, enter);
  }
  /**
  Move to the next node in a last-to-first pre-order traversal. A
  node is followed by its last child or, if it has none, its
  previous sibling or the previous sibling of the first parent
  node that has one.
  */
  prev(enter = true) {
    return this.move(-1, enter);
  }
  /**
  Move the cursor to the innermost node that covers `pos`. If
  `side` is -1, it will enter nodes that end at `pos`. If it is 1,
  it will enter nodes that start at `pos`.
  */
  moveTo(pos, side = 0) {
    while (this.from == this.to || (side < 1 ? this.from >= pos : this.from > pos) || (side > -1 ? this.to <= pos : this.to < pos))
      if (!this.parent())
        break;
    while (this.enterChild(1, pos, side)) {
    }
    return this;
  }
  /**
  Get a [syntax node](#common.SyntaxNode) at the cursor's current
  position.
  */
  get node() {
    if (!this.buffer)
      return this._tree;
    let cache = this.bufferNode, result = null, depth = 0;
    if (cache && cache.context == this.buffer) {
      scan: for (let index = this.index, d = this.stack.length; d >= 0; ) {
        for (let c = cache; c; c = c._parent)
          if (c.index == index) {
            if (index == this.index)
              return c;
            result = c;
            depth = d + 1;
            break scan;
          }
        index = this.stack[--d];
      }
    }
    for (let i = depth; i < this.stack.length; i++)
      result = new BufferNode(this.buffer, result, this.stack[i]);
    return this.bufferNode = new BufferNode(this.buffer, result, this.index);
  }
  /**
  Get the [tree](#common.Tree) that represents the current node, if
  any. Will return null when the node is in a [tree
  buffer](#common.TreeBuffer).
  */
  get tree() {
    return this.buffer ? null : this._tree._tree;
  }
  /**
  Iterate over the current node and all its descendants, calling
  `enter` when entering a node and `leave`, if given, when leaving
  one. When `enter` returns `false`, any children of that node are
  skipped, and `leave` isn't called for it.
  */
  iterate(enter, leave) {
    for (let depth = 0; ; ) {
      let mustLeave = false;
      if (this.type.isAnonymous || enter(this) !== false) {
        if (this.firstChild()) {
          depth++;
          continue;
        }
        if (!this.type.isAnonymous)
          mustLeave = true;
      }
      for (; ; ) {
        if (mustLeave && leave)
          leave(this);
        mustLeave = this.type.isAnonymous;
        if (!depth)
          return;
        if (this.nextSibling())
          break;
        this.parent();
        depth--;
        mustLeave = true;
      }
    }
  }
  /**
  Test whether the current node matches a given context—a sequence
  of direct parent node names. Empty strings in the context array
  are treated as wildcards.
  */
  matchContext(context) {
    if (!this.buffer)
      return matchNodeContext(this.node.parent, context);
    let { buffer } = this.buffer, { types } = buffer.set;
    for (let i = context.length - 1, d = this.stack.length - 1; i >= 0; d--) {
      if (d < 0)
        return matchNodeContext(this._tree, context, i);
      let type = types[buffer.buffer[this.stack[d]]];
      if (!type.isAnonymous) {
        if (context[i] && context[i] != type.name)
          return false;
        i--;
      }
    }
    return true;
  }
};
function hasChild(tree) {
  return tree.children.some((ch) => ch instanceof TreeBuffer || !ch.type.isAnonymous || hasChild(ch));
}
function buildTree(data) {
  var _a;
  let { buffer, nodeSet, maxBufferLength = DefaultBufferLength, reused = [], minRepeatType = nodeSet.types.length } = data;
  let cursor = Array.isArray(buffer) ? new FlatBufferCursor(buffer, buffer.length) : buffer;
  let types = nodeSet.types;
  let contextHash = 0, lookAhead = 0;
  function takeNode(parentStart, minPos, children2, positions2, inRepeat, depth) {
    let { id, start, end, size } = cursor;
    let lookAheadAtStart = lookAhead, contextAtStart = contextHash;
    if (size < 0) {
      cursor.next();
      if (size == -1) {
        let node2 = reused[id];
        children2.push(node2);
        positions2.push(start - parentStart);
        return;
      } else if (size == -3) {
        contextHash = id;
        return;
      } else if (size == -4) {
        lookAhead = id;
        return;
      } else {
        throw new RangeError(`Unrecognized record size: ${size}`);
      }
    }
    let type = types[id], node, buffer2;
    let startPos = start - parentStart;
    if (end - start <= maxBufferLength && (buffer2 = findBufferSize(cursor.pos - minPos, inRepeat))) {
      let data2 = new Uint16Array(buffer2.size - buffer2.skip);
      let endPos = cursor.pos - buffer2.size, index = data2.length;
      while (cursor.pos > endPos)
        index = copyToBuffer(buffer2.start, data2, index);
      node = new TreeBuffer(data2, end - buffer2.start, nodeSet);
      startPos = buffer2.start - parentStart;
    } else {
      let endPos = cursor.pos - size;
      cursor.next();
      let localChildren = [], localPositions = [];
      let localInRepeat = id >= minRepeatType ? id : -1;
      let lastGroup = 0, lastEnd = end, groupLookAhead = lookAheadAtStart;
      while (cursor.pos > endPos) {
        if (localInRepeat >= 0 && cursor.id == localInRepeat && cursor.size >= 0) {
          if (cursor.end <= lastEnd - maxBufferLength) {
            makeRepeatLeaf(localChildren, localPositions, start, lastGroup, cursor.end, lastEnd, localInRepeat, groupLookAhead, contextAtStart);
            lastGroup = localChildren.length;
            lastEnd = cursor.end;
            groupLookAhead = lookAhead;
          }
          cursor.next();
        } else if (depth > 2500) {
          takeFlatNode(start, endPos, localChildren, localPositions);
        } else {
          if (localInRepeat >= 0 && cursor.size == -1 && reused[cursor.id].type == nodeSet.types[localInRepeat]) {
            if (lastGroup < localChildren.length)
              makeRepeatLeaf(localChildren, localPositions, start, lastGroup, cursor.end, lastEnd, localInRepeat, groupLookAhead, contextAtStart);
            lastGroup = localChildren.length + 1;
            lastEnd = cursor.start;
            groupLookAhead = lookAhead;
          }
          takeNode(start, endPos, localChildren, localPositions, localInRepeat, depth + 1);
        }
      }
      if (localInRepeat >= 0 && lastGroup > 0 && lastGroup < localChildren.length)
        makeRepeatLeaf(localChildren, localPositions, start, lastGroup, start, lastEnd, localInRepeat, groupLookAhead, contextAtStart);
      localChildren.reverse();
      localPositions.reverse();
      if (localInRepeat > -1 && lastGroup > 0) {
        let make = makeBalanced(type, contextAtStart);
        node = balanceRange(type, localChildren, localPositions, 0, localChildren.length, 0, end - start, make, make);
      } else {
        node = makeTree(type, localChildren, localPositions, end - start, lookAheadAtStart - end, contextAtStart);
      }
    }
    children2.push(node);
    positions2.push(startPos);
  }
  function takeFlatNode(parentStart, minPos, children2, positions2) {
    let nodes = [];
    let nodeCount = 0, stopAt = -1;
    while (cursor.pos > minPos) {
      let { id, start, end, size } = cursor;
      if (size > 4) {
        cursor.next();
      } else if (stopAt > -1 && start < stopAt) {
        break;
      } else {
        if (stopAt < 0)
          stopAt = end - maxBufferLength;
        nodes.push(id, start, end);
        nodeCount++;
        cursor.next();
      }
    }
    if (nodeCount) {
      let buffer2 = new Uint16Array(nodeCount * 4);
      let start = nodes[nodes.length - 2];
      for (let i = nodes.length - 3, j = 0; i >= 0; i -= 3) {
        buffer2[j++] = nodes[i];
        buffer2[j++] = nodes[i + 1] - start;
        buffer2[j++] = nodes[i + 2] - start;
        buffer2[j++] = j;
      }
      children2.push(new TreeBuffer(buffer2, nodes[2] - start, nodeSet));
      positions2.push(start - parentStart);
    }
  }
  function makeBalanced(type, contextHash2) {
    return (children2, positions2, length2) => {
      let lookAhead2 = 0, lastI = children2.length - 1, last, lookAheadProp;
      if (lastI >= 0 && (last = children2[lastI]) instanceof Tree) {
        if (!lastI && last.type == type && last.length == length2)
          return last;
        if (lookAheadProp = last.prop(NodeProp.lookAhead))
          lookAhead2 = positions2[lastI] + last.length + lookAheadProp - length2;
      }
      return makeTree(type, children2, positions2, length2, lookAhead2, contextHash2);
    };
  }
  function makeRepeatLeaf(children2, positions2, base, i, from, to, type, lookAhead2, contextHash2) {
    let localChildren = [], localPositions = [];
    while (children2.length > i) {
      localChildren.push(children2.pop());
      localPositions.push(positions2.pop() + base - from);
    }
    children2.push(makeTree(nodeSet.types[type], localChildren, localPositions, to - from, lookAhead2 - to, contextHash2));
    positions2.push(from - base);
  }
  function makeTree(type, children2, positions2, length2, lookAhead2, contextHash2, props) {
    if (contextHash2) {
      let pair = [NodeProp.contextHash, contextHash2];
      props = props ? [pair].concat(props) : [pair];
    }
    if (lookAhead2 > 25) {
      let pair = [NodeProp.lookAhead, lookAhead2];
      props = props ? [pair].concat(props) : [pair];
    }
    return new Tree(type, children2, positions2, length2, props);
  }
  function findBufferSize(maxSize, inRepeat) {
    let fork = cursor.fork();
    let size = 0, start = 0, skip = 0, minStart = fork.end - maxBufferLength;
    let result = { size: 0, start: 0, skip: 0 };
    scan: for (let minPos = fork.pos - maxSize; fork.pos > minPos; ) {
      let nodeSize2 = fork.size;
      if (fork.id == inRepeat && nodeSize2 >= 0) {
        result.size = size;
        result.start = start;
        result.skip = skip;
        skip += 4;
        size += 4;
        fork.next();
        continue;
      }
      let startPos = fork.pos - nodeSize2;
      if (nodeSize2 < 0 || startPos < minPos || fork.start < minStart)
        break;
      let localSkipped = fork.id >= minRepeatType ? 4 : 0;
      let nodeStart = fork.start;
      fork.next();
      while (fork.pos > startPos) {
        if (fork.size < 0) {
          if (fork.size == -3 || fork.size == -4)
            localSkipped += 4;
          else
            break scan;
        } else if (fork.id >= minRepeatType) {
          localSkipped += 4;
        }
        fork.next();
      }
      start = nodeStart;
      size += nodeSize2;
      skip += localSkipped;
    }
    if (inRepeat < 0 || size == maxSize) {
      result.size = size;
      result.start = start;
      result.skip = skip;
    }
    return result.size > 4 ? result : void 0;
  }
  function copyToBuffer(bufferStart, buffer2, index) {
    let { id, start, end, size } = cursor;
    cursor.next();
    if (size >= 0 && id < minRepeatType) {
      let startIndex = index;
      if (size > 4) {
        let endPos = cursor.pos - (size - 4);
        while (cursor.pos > endPos)
          index = copyToBuffer(bufferStart, buffer2, index);
      }
      buffer2[--index] = startIndex;
      buffer2[--index] = end - bufferStart;
      buffer2[--index] = start - bufferStart;
      buffer2[--index] = id;
    } else if (size == -3) {
      contextHash = id;
    } else if (size == -4) {
      lookAhead = id;
    }
    return index;
  }
  let children = [], positions = [];
  while (cursor.pos > 0)
    takeNode(data.start || 0, data.bufferStart || 0, children, positions, -1, 0);
  let length = (_a = data.length) !== null && _a !== void 0 ? _a : children.length ? positions[0] + children[0].length : 0;
  return new Tree(types[data.topID], children.reverse(), positions.reverse(), length);
}
var nodeSizeCache = /* @__PURE__ */ new WeakMap();
function nodeSize(balanceType, node) {
  if (!balanceType.isAnonymous || node instanceof TreeBuffer || node.type != balanceType)
    return 1;
  let size = nodeSizeCache.get(node);
  if (size == null) {
    size = 1;
    for (let child of node.children) {
      if (child.type != balanceType || !(child instanceof Tree)) {
        size = 1;
        break;
      }
      size += nodeSize(balanceType, child);
    }
    nodeSizeCache.set(node, size);
  }
  return size;
}
function balanceRange(balanceType, children, positions, from, to, start, length, mkTop, mkTree) {
  let total = 0;
  for (let i = from; i < to; i++)
    total += nodeSize(balanceType, children[i]);
  let maxChild = Math.ceil(
    total * 1.5 / 8
    /* Balance.BranchFactor */
  );
  let localChildren = [], localPositions = [];
  function divide(children2, positions2, from2, to2, offset) {
    for (let i = from2; i < to2; ) {
      let groupFrom = i, groupStart = positions2[i], groupSize = nodeSize(balanceType, children2[i]);
      i++;
      for (; i < to2; i++) {
        let nextSize = nodeSize(balanceType, children2[i]);
        if (groupSize + nextSize >= maxChild)
          break;
        groupSize += nextSize;
      }
      if (i == groupFrom + 1) {
        if (groupSize > maxChild) {
          let only = children2[groupFrom];
          divide(only.children, only.positions, 0, only.children.length, positions2[groupFrom] + offset);
          continue;
        }
        localChildren.push(children2[groupFrom]);
      } else {
        let length2 = positions2[i - 1] + children2[i - 1].length - groupStart;
        localChildren.push(balanceRange(balanceType, children2, positions2, groupFrom, i, groupStart, length2, null, mkTree));
      }
      localPositions.push(groupStart + offset - start);
    }
  }
  divide(children, positions, from, to, 0);
  return (mkTop || mkTree)(localChildren, localPositions, length);
}
var TreeFragment = class _TreeFragment {
  /**
  Construct a tree fragment. You'll usually want to use
  [`addTree`](#common.TreeFragment^addTree) and
  [`applyChanges`](#common.TreeFragment^applyChanges) instead of
  calling this directly.
  */
  constructor(from, to, tree, offset, openStart = false, openEnd = false) {
    this.from = from;
    this.to = to;
    this.tree = tree;
    this.offset = offset;
    this.open = (openStart ? 1 : 0) | (openEnd ? 2 : 0);
  }
  /**
  Whether the start of the fragment represents the start of a
  parse, or the end of a change. (In the second case, it may not
  be safe to reuse some nodes at the start, depending on the
  parsing algorithm.)
  */
  get openStart() {
    return (this.open & 1) > 0;
  }
  /**
  Whether the end of the fragment represents the end of a
  full-document parse, or the start of a change.
  */
  get openEnd() {
    return (this.open & 2) > 0;
  }
  /**
  Create a set of fragments from a freshly parsed tree, or update
  an existing set of fragments by replacing the ones that overlap
  with a tree with content from the new tree. When `partial` is
  true, the parse is treated as incomplete, and the resulting
  fragment has [`openEnd`](#common.TreeFragment.openEnd) set to
  true.
  */
  static addTree(tree, fragments = [], partial = false) {
    let result = [new _TreeFragment(0, tree.length, tree, 0, false, partial)];
    for (let f of fragments)
      if (f.to > tree.length)
        result.push(f);
    return result;
  }
  /**
  Apply a set of edits to an array of fragments, removing or
  splitting fragments as necessary to remove edited ranges, and
  adjusting offsets for fragments that moved.
  */
  static applyChanges(fragments, changes, minGap = 128) {
    if (!changes.length)
      return fragments;
    let result = [];
    let fI = 1, nextF = fragments.length ? fragments[0] : null;
    for (let cI = 0, pos = 0, off = 0; ; cI++) {
      let nextC = cI < changes.length ? changes[cI] : null;
      let nextPos = nextC ? nextC.fromA : 1e9;
      if (nextPos - pos >= minGap)
        while (nextF && nextF.from < nextPos) {
          let cut = nextF;
          if (pos >= cut.from || nextPos <= cut.to || off) {
            let fFrom = Math.max(cut.from, pos) - off, fTo = Math.min(cut.to, nextPos) - off;
            cut = fFrom >= fTo ? null : new _TreeFragment(fFrom, fTo, cut.tree, cut.offset + off, cI > 0, !!nextC);
          }
          if (cut)
            result.push(cut);
          if (nextF.to > nextPos)
            break;
          nextF = fI < fragments.length ? fragments[fI++] : null;
        }
      if (!nextC)
        break;
      pos = nextC.toA;
      off = nextC.toA - nextC.toB;
    }
    return result;
  }
};
var Parser = class {
  /**
  Start a parse, returning a [partial parse](#common.PartialParse)
  object. [`fragments`](#common.TreeFragment) can be passed in to
  make the parse incremental.
  
  By default, the entire input is parsed. You can pass `ranges`,
  which should be a sorted array of non-empty, non-overlapping
  ranges, to parse only those ranges. The tree returned in that
  case will start at `ranges[0].from`.
  */
  startParse(input2, fragments, ranges) {
    if (typeof input2 == "string")
      input2 = new StringInput(input2);
    ranges = !ranges ? [new Range(0, input2.length)] : ranges.length ? ranges.map((r) => new Range(r.from, r.to)) : [new Range(0, 0)];
    return this.createParse(input2, fragments || [], ranges);
  }
  /**
  Run a full parse, returning the resulting tree.
  */
  parse(input2, fragments, ranges) {
    let parse = this.startParse(input2, fragments, ranges);
    for (; ; ) {
      let done = parse.advance();
      if (done)
        return done;
    }
  }
};
var StringInput = class {
  constructor(string2) {
    this.string = string2;
  }
  get length() {
    return this.string.length;
  }
  chunk(from) {
    return this.string.slice(from);
  }
  get lineChunks() {
    return false;
  }
  read(from, to) {
    return this.string.slice(from, to);
  }
};
var stoppedInner = new NodeProp({ perNode: true });

// node_modules/@lezer/highlight/dist/index.js
var nextTagID = 0;
var Tag = class _Tag {
  /**
  @internal
  */
  constructor(name2, set, base, modified) {
    this.name = name2;
    this.set = set;
    this.base = base;
    this.modified = modified;
    this.id = nextTagID++;
  }
  toString() {
    let { name: name2 } = this;
    for (let mod of this.modified)
      if (mod.name)
        name2 = `${mod.name}(${name2})`;
    return name2;
  }
  static define(nameOrParent, parent) {
    let name2 = typeof nameOrParent == "string" ? nameOrParent : "?";
    if (nameOrParent instanceof _Tag)
      parent = nameOrParent;
    if (parent === null || parent === void 0 ? void 0 : parent.base)
      throw new Error("Can not derive from a modified tag");
    let tag = new _Tag(name2, [], null, []);
    tag.set.push(tag);
    if (parent)
      for (let t2 of parent.set)
        tag.set.push(t2);
    return tag;
  }
  /**
  Define a tag _modifier_, which is a function that, given a tag,
  will return a tag that is a subtag of the original. Applying the
  same modifier to a twice tag will return the same value (`m1(t1)
  == m1(t1)`) and applying multiple modifiers will, regardless or
  order, produce the same tag (`m1(m2(t1)) == m2(m1(t1))`).
  
  When multiple modifiers are applied to a given base tag, each
  smaller set of modifiers is registered as a parent, so that for
  example `m1(m2(m3(t1)))` is a subtype of `m1(m2(t1))`,
  `m1(m3(t1)`, and so on.
  */
  static defineModifier(name2) {
    let mod = new Modifier(name2);
    return (tag) => {
      if (tag.modified.indexOf(mod) > -1)
        return tag;
      return Modifier.get(tag.base || tag, tag.modified.concat(mod).sort((a, b) => a.id - b.id));
    };
  }
};
var nextModifierID = 0;
var Modifier = class _Modifier {
  constructor(name2) {
    this.name = name2;
    this.instances = [];
    this.id = nextModifierID++;
  }
  static get(base, mods) {
    if (!mods.length)
      return base;
    let exists = mods[0].instances.find((t2) => t2.base == base && sameArray(mods, t2.modified));
    if (exists)
      return exists;
    let set = [], tag = new Tag(base.name, set, base, mods);
    for (let m of mods)
      m.instances.push(tag);
    let configs = powerSet(mods);
    for (let parent of base.set)
      if (!parent.modified.length)
        for (let config of configs)
          set.push(_Modifier.get(parent, config));
    return tag;
  }
};
function sameArray(a, b) {
  return a.length == b.length && a.every((x, i) => x == b[i]);
}
function powerSet(array) {
  let sets = [[]];
  for (let i = 0; i < array.length; i++) {
    for (let j = 0, e = sets.length; j < e; j++) {
      sets.push(sets[j].concat(array[i]));
    }
  }
  return sets.sort((a, b) => b.length - a.length);
}
function styleTags(spec) {
  let byName = /* @__PURE__ */ Object.create(null);
  for (let prop in spec) {
    let tags2 = spec[prop];
    if (!Array.isArray(tags2))
      tags2 = [tags2];
    for (let part of prop.split(" "))
      if (part) {
        let pieces = [], mode = 2, rest = part;
        for (let pos = 0; ; ) {
          if (rest == "..." && pos > 0 && pos + 3 == part.length) {
            mode = 1;
            break;
          }
          let m = /^"(?:[^"\\]|\\.)*?"|[^\/!]+/.exec(rest);
          if (!m)
            throw new RangeError("Invalid path: " + part);
          pieces.push(m[0] == "*" ? "" : m[0][0] == '"' ? JSON.parse(m[0]) : m[0]);
          pos += m[0].length;
          if (pos == part.length)
            break;
          let next = part[pos++];
          if (pos == part.length && next == "!") {
            mode = 0;
            break;
          }
          if (next != "/")
            throw new RangeError("Invalid path: " + part);
          rest = part.slice(pos);
        }
        let last = pieces.length - 1, inner = pieces[last];
        if (!inner)
          throw new RangeError("Invalid path: " + part);
        let rule = new Rule(tags2, mode, last > 0 ? pieces.slice(0, last) : null);
        byName[inner] = rule.sort(byName[inner]);
      }
  }
  return ruleNodeProp.add(byName);
}
var ruleNodeProp = new NodeProp({
  combine(a, b) {
    let cur, root, take;
    while (a || b) {
      if (!a || b && a.depth <= b.depth) {
        take = b;
        b = b.next;
      } else {
        take = a;
        a = a.next;
      }
      if (cur && cur.mode == take.mode && !take.context && !cur.context)
        continue;
      let copy = new Rule(take.tags, take.mode, take.context);
      if (cur)
        cur.next = copy;
      else
        root = copy;
      cur = copy;
    }
    return root;
  }
});
var Rule = class {
  constructor(tags2, mode, context, next) {
    this.tags = tags2;
    this.mode = mode;
    this.context = context;
    this.next = next;
  }
  get opaque() {
    return this.mode == 0;
  }
  get inherit() {
    return this.mode == 1;
  }
  sort(other) {
    if (!other || other.depth < this.depth) {
      this.next = other;
      return this;
    }
    other.next = this.sort(other.next);
    return other;
  }
  get depth() {
    return this.context ? this.context.length : 0;
  }
};
Rule.empty = new Rule([], 2, null);
function tagHighlighter(tags2, options) {
  let map = /* @__PURE__ */ Object.create(null);
  for (let style of tags2) {
    if (!Array.isArray(style.tag))
      map[style.tag.id] = style.class;
    else
      for (let tag of style.tag)
        map[tag.id] = style.class;
  }
  let { scope, all = null } = options || {};
  return {
    style: (tags3) => {
      let cls = all;
      for (let tag of tags3) {
        for (let sub of tag.set) {
          let tagClass = map[sub.id];
          if (tagClass) {
            cls = cls ? cls + " " + tagClass : tagClass;
            break;
          }
        }
      }
      return cls;
    },
    scope
  };
}
var t = Tag.define;
var comment = t();
var name = t();
var typeName = t(name);
var propertyName = t(name);
var literal = t();
var string = t(literal);
var number = t(literal);
var content = t();
var heading = t(content);
var keyword = t();
var operator = t();
var punctuation = t();
var bracket = t(punctuation);
var meta = t();
var tags = {
  /**
  A comment.
  */
  comment,
  /**
  A line [comment](#highlight.tags.comment).
  */
  lineComment: t(comment),
  /**
  A block [comment](#highlight.tags.comment).
  */
  blockComment: t(comment),
  /**
  A documentation [comment](#highlight.tags.comment).
  */
  docComment: t(comment),
  /**
  Any kind of identifier.
  */
  name,
  /**
  The [name](#highlight.tags.name) of a variable.
  */
  variableName: t(name),
  /**
  A type [name](#highlight.tags.name).
  */
  typeName,
  /**
  A tag name (subtag of [`typeName`](#highlight.tags.typeName)).
  */
  tagName: t(typeName),
  /**
  A property or field [name](#highlight.tags.name).
  */
  propertyName,
  /**
  An attribute name (subtag of [`propertyName`](#highlight.tags.propertyName)).
  */
  attributeName: t(propertyName),
  /**
  The [name](#highlight.tags.name) of a class.
  */
  className: t(name),
  /**
  A label [name](#highlight.tags.name).
  */
  labelName: t(name),
  /**
  A namespace [name](#highlight.tags.name).
  */
  namespace: t(name),
  /**
  The [name](#highlight.tags.name) of a macro.
  */
  macroName: t(name),
  /**
  A literal value.
  */
  literal,
  /**
  A string [literal](#highlight.tags.literal).
  */
  string,
  /**
  A documentation [string](#highlight.tags.string).
  */
  docString: t(string),
  /**
  A character literal (subtag of [string](#highlight.tags.string)).
  */
  character: t(string),
  /**
  An attribute value (subtag of [string](#highlight.tags.string)).
  */
  attributeValue: t(string),
  /**
  A number [literal](#highlight.tags.literal).
  */
  number,
  /**
  An integer [number](#highlight.tags.number) literal.
  */
  integer: t(number),
  /**
  A floating-point [number](#highlight.tags.number) literal.
  */
  float: t(number),
  /**
  A boolean [literal](#highlight.tags.literal).
  */
  bool: t(literal),
  /**
  Regular expression [literal](#highlight.tags.literal).
  */
  regexp: t(literal),
  /**
  An escape [literal](#highlight.tags.literal), for example a
  backslash escape in a string.
  */
  escape: t(literal),
  /**
  A color [literal](#highlight.tags.literal).
  */
  color: t(literal),
  /**
  A URL [literal](#highlight.tags.literal).
  */
  url: t(literal),
  /**
  A language keyword.
  */
  keyword,
  /**
  The [keyword](#highlight.tags.keyword) for the self or this
  object.
  */
  self: t(keyword),
  /**
  The [keyword](#highlight.tags.keyword) for null.
  */
  null: t(keyword),
  /**
  A [keyword](#highlight.tags.keyword) denoting some atomic value.
  */
  atom: t(keyword),
  /**
  A [keyword](#highlight.tags.keyword) that represents a unit.
  */
  unit: t(keyword),
  /**
  A modifier [keyword](#highlight.tags.keyword).
  */
  modifier: t(keyword),
  /**
  A [keyword](#highlight.tags.keyword) that acts as an operator.
  */
  operatorKeyword: t(keyword),
  /**
  A control-flow related [keyword](#highlight.tags.keyword).
  */
  controlKeyword: t(keyword),
  /**
  A [keyword](#highlight.tags.keyword) that defines something.
  */
  definitionKeyword: t(keyword),
  /**
  A [keyword](#highlight.tags.keyword) related to defining or
  interfacing with modules.
  */
  moduleKeyword: t(keyword),
  /**
  An operator.
  */
  operator,
  /**
  An [operator](#highlight.tags.operator) that dereferences something.
  */
  derefOperator: t(operator),
  /**
  Arithmetic-related [operator](#highlight.tags.operator).
  */
  arithmeticOperator: t(operator),
  /**
  Logical [operator](#highlight.tags.operator).
  */
  logicOperator: t(operator),
  /**
  Bit [operator](#highlight.tags.operator).
  */
  bitwiseOperator: t(operator),
  /**
  Comparison [operator](#highlight.tags.operator).
  */
  compareOperator: t(operator),
  /**
  [Operator](#highlight.tags.operator) that updates its operand.
  */
  updateOperator: t(operator),
  /**
  [Operator](#highlight.tags.operator) that defines something.
  */
  definitionOperator: t(operator),
  /**
  Type-related [operator](#highlight.tags.operator).
  */
  typeOperator: t(operator),
  /**
  Control-flow [operator](#highlight.tags.operator).
  */
  controlOperator: t(operator),
  /**
  Program or markup punctuation.
  */
  punctuation,
  /**
  [Punctuation](#highlight.tags.punctuation) that separates
  things.
  */
  separator: t(punctuation),
  /**
  Bracket-style [punctuation](#highlight.tags.punctuation).
  */
  bracket,
  /**
  Angle [brackets](#highlight.tags.bracket) (usually `<` and `>`
  tokens).
  */
  angleBracket: t(bracket),
  /**
  Square [brackets](#highlight.tags.bracket) (usually `[` and `]`
  tokens).
  */
  squareBracket: t(bracket),
  /**
  Parentheses (usually `(` and `)` tokens). Subtag of
  [bracket](#highlight.tags.bracket).
  */
  paren: t(bracket),
  /**
  Braces (usually `{` and `}` tokens). Subtag of
  [bracket](#highlight.tags.bracket).
  */
  brace: t(bracket),
  /**
  Content, for example plain text in XML or markup documents.
  */
  content,
  /**
  [Content](#highlight.tags.content) that represents a heading.
  */
  heading,
  /**
  A level 1 [heading](#highlight.tags.heading).
  */
  heading1: t(heading),
  /**
  A level 2 [heading](#highlight.tags.heading).
  */
  heading2: t(heading),
  /**
  A level 3 [heading](#highlight.tags.heading).
  */
  heading3: t(heading),
  /**
  A level 4 [heading](#highlight.tags.heading).
  */
  heading4: t(heading),
  /**
  A level 5 [heading](#highlight.tags.heading).
  */
  heading5: t(heading),
  /**
  A level 6 [heading](#highlight.tags.heading).
  */
  heading6: t(heading),
  /**
  A prose [content](#highlight.tags.content) separator (such as a horizontal rule).
  */
  contentSeparator: t(content),
  /**
  [Content](#highlight.tags.content) that represents a list.
  */
  list: t(content),
  /**
  [Content](#highlight.tags.content) that represents a quote.
  */
  quote: t(content),
  /**
  [Content](#highlight.tags.content) that is emphasized.
  */
  emphasis: t(content),
  /**
  [Content](#highlight.tags.content) that is styled strong.
  */
  strong: t(content),
  /**
  [Content](#highlight.tags.content) that is part of a link.
  */
  link: t(content),
  /**
  [Content](#highlight.tags.content) that is styled as code or
  monospace.
  */
  monospace: t(content),
  /**
  [Content](#highlight.tags.content) that has a strike-through
  style.
  */
  strikethrough: t(content),
  /**
  Inserted text in a change-tracking format.
  */
  inserted: t(),
  /**
  Deleted text.
  */
  deleted: t(),
  /**
  Changed text.
  */
  changed: t(),
  /**
  An invalid or unsyntactic element.
  */
  invalid: t(),
  /**
  Metadata or meta-instruction.
  */
  meta,
  /**
  [Metadata](#highlight.tags.meta) that applies to the entire
  document.
  */
  documentMeta: t(meta),
  /**
  [Metadata](#highlight.tags.meta) that annotates or adds
  attributes to a given syntactic element.
  */
  annotation: t(meta),
  /**
  Processing instruction or preprocessor directive. Subtag of
  [meta](#highlight.tags.meta).
  */
  processingInstruction: t(meta),
  /**
  [Modifier](#highlight.Tag^defineModifier) that indicates that a
  given element is being defined. Expected to be used with the
  various [name](#highlight.tags.name) tags.
  */
  definition: Tag.defineModifier("definition"),
  /**
  [Modifier](#highlight.Tag^defineModifier) that indicates that
  something is constant. Mostly expected to be used with
  [variable names](#highlight.tags.variableName).
  */
  constant: Tag.defineModifier("constant"),
  /**
  [Modifier](#highlight.Tag^defineModifier) used to indicate that
  a [variable](#highlight.tags.variableName) or [property
  name](#highlight.tags.propertyName) is being called or defined
  as a function.
  */
  function: Tag.defineModifier("function"),
  /**
  [Modifier](#highlight.Tag^defineModifier) that can be applied to
  [names](#highlight.tags.name) to indicate that they belong to
  the language's standard environment.
  */
  standard: Tag.defineModifier("standard"),
  /**
  [Modifier](#highlight.Tag^defineModifier) that indicates a given
  [names](#highlight.tags.name) is local to some scope.
  */
  local: Tag.defineModifier("local"),
  /**
  A generic variant [modifier](#highlight.Tag^defineModifier) that
  can be used to tag language-specific alternative variants of
  some common tag. It is recommended for themes to define special
  forms of at least the [string](#highlight.tags.string) and
  [variable name](#highlight.tags.variableName) tags, since those
  come up a lot.
  */
  special: Tag.defineModifier("special")
};
for (let name2 in tags) {
  let val = tags[name2];
  if (val instanceof Tag)
    val.name = name2;
}
var classHighlighter = tagHighlighter([
  { tag: tags.link, class: "tok-link" },
  { tag: tags.heading, class: "tok-heading" },
  { tag: tags.emphasis, class: "tok-emphasis" },
  { tag: tags.strong, class: "tok-strong" },
  { tag: tags.keyword, class: "tok-keyword" },
  { tag: tags.atom, class: "tok-atom" },
  { tag: tags.bool, class: "tok-bool" },
  { tag: tags.url, class: "tok-url" },
  { tag: tags.labelName, class: "tok-labelName" },
  { tag: tags.inserted, class: "tok-inserted" },
  { tag: tags.deleted, class: "tok-deleted" },
  { tag: tags.literal, class: "tok-literal" },
  { tag: tags.string, class: "tok-string" },
  { tag: tags.number, class: "tok-number" },
  { tag: [tags.regexp, tags.escape, tags.special(tags.string)], class: "tok-string2" },
  { tag: tags.variableName, class: "tok-variableName" },
  { tag: tags.local(tags.variableName), class: "tok-variableName tok-local" },
  { tag: tags.definition(tags.variableName), class: "tok-variableName tok-definition" },
  { tag: tags.special(tags.variableName), class: "tok-variableName2" },
  { tag: tags.definition(tags.propertyName), class: "tok-propertyName tok-definition" },
  { tag: tags.typeName, class: "tok-typeName" },
  { tag: tags.namespace, class: "tok-namespace" },
  { tag: tags.className, class: "tok-className" },
  { tag: tags.macroName, class: "tok-macroName" },
  { tag: tags.propertyName, class: "tok-propertyName" },
  { tag: tags.operator, class: "tok-operator" },
  { tag: tags.comment, class: "tok-comment" },
  { tag: tags.meta, class: "tok-meta" },
  { tag: tags.invalid, class: "tok-invalid" },
  { tag: tags.punctuation, class: "tok-punctuation" }
]);

// node_modules/@lezer/markdown/dist/index.js
var CompositeBlock = class _CompositeBlock {
  static create(type, value, from, parentHash, end) {
    let hash = parentHash + (parentHash << 8) + type + (value << 4) | 0;
    return new _CompositeBlock(type, value, from, hash, end, [], []);
  }
  constructor(type, value, from, hash, end, children, positions) {
    this.type = type;
    this.value = value;
    this.from = from;
    this.hash = hash;
    this.end = end;
    this.children = children;
    this.positions = positions;
    this.blankFirstLine = false;
    this.hashProp = [[NodeProp.contextHash, hash]];
  }
  addChild(child, pos) {
    if (child.prop(NodeProp.contextHash) != this.hash)
      child = new Tree(child.type, child.children, child.positions, child.length, this.hashProp);
    this.children.push(child);
    this.positions.push(pos);
  }
  toTree(nodeSet, end = this.end) {
    let last = this.children.length - 1;
    if (last >= 0)
      end = Math.max(end, this.positions[last] + this.children[last].length + this.from);
    return new Tree(nodeSet.types[this.type], this.children, this.positions, end - this.from).balance({
      makeTree: (children, positions, length) => new Tree(NodeType.none, children, positions, length, this.hashProp)
    });
  }
};
var Type;
(function(Type2) {
  Type2[Type2["Document"] = 1] = "Document";
  Type2[Type2["CodeBlock"] = 2] = "CodeBlock";
  Type2[Type2["FencedCode"] = 3] = "FencedCode";
  Type2[Type2["Blockquote"] = 4] = "Blockquote";
  Type2[Type2["HorizontalRule"] = 5] = "HorizontalRule";
  Type2[Type2["BulletList"] = 6] = "BulletList";
  Type2[Type2["OrderedList"] = 7] = "OrderedList";
  Type2[Type2["ListItem"] = 8] = "ListItem";
  Type2[Type2["ATXHeading1"] = 9] = "ATXHeading1";
  Type2[Type2["ATXHeading2"] = 10] = "ATXHeading2";
  Type2[Type2["ATXHeading3"] = 11] = "ATXHeading3";
  Type2[Type2["ATXHeading4"] = 12] = "ATXHeading4";
  Type2[Type2["ATXHeading5"] = 13] = "ATXHeading5";
  Type2[Type2["ATXHeading6"] = 14] = "ATXHeading6";
  Type2[Type2["SetextHeading1"] = 15] = "SetextHeading1";
  Type2[Type2["SetextHeading2"] = 16] = "SetextHeading2";
  Type2[Type2["HTMLBlock"] = 17] = "HTMLBlock";
  Type2[Type2["LinkReference"] = 18] = "LinkReference";
  Type2[Type2["Paragraph"] = 19] = "Paragraph";
  Type2[Type2["CommentBlock"] = 20] = "CommentBlock";
  Type2[Type2["ProcessingInstructionBlock"] = 21] = "ProcessingInstructionBlock";
  Type2[Type2["Escape"] = 22] = "Escape";
  Type2[Type2["Entity"] = 23] = "Entity";
  Type2[Type2["HardBreak"] = 24] = "HardBreak";
  Type2[Type2["Emphasis"] = 25] = "Emphasis";
  Type2[Type2["StrongEmphasis"] = 26] = "StrongEmphasis";
  Type2[Type2["Link"] = 27] = "Link";
  Type2[Type2["Image"] = 28] = "Image";
  Type2[Type2["InlineCode"] = 29] = "InlineCode";
  Type2[Type2["HTMLTag"] = 30] = "HTMLTag";
  Type2[Type2["Comment"] = 31] = "Comment";
  Type2[Type2["ProcessingInstruction"] = 32] = "ProcessingInstruction";
  Type2[Type2["Autolink"] = 33] = "Autolink";
  Type2[Type2["HeaderMark"] = 34] = "HeaderMark";
  Type2[Type2["QuoteMark"] = 35] = "QuoteMark";
  Type2[Type2["ListMark"] = 36] = "ListMark";
  Type2[Type2["LinkMark"] = 37] = "LinkMark";
  Type2[Type2["EmphasisMark"] = 38] = "EmphasisMark";
  Type2[Type2["CodeMark"] = 39] = "CodeMark";
  Type2[Type2["CodeText"] = 40] = "CodeText";
  Type2[Type2["CodeInfo"] = 41] = "CodeInfo";
  Type2[Type2["LinkTitle"] = 42] = "LinkTitle";
  Type2[Type2["LinkLabel"] = 43] = "LinkLabel";
  Type2[Type2["URL"] = 44] = "URL";
})(Type || (Type = {}));
var LeafBlock = class {
  /**
  @internal
  */
  constructor(start, content2) {
    this.start = start;
    this.content = content2;
    this.marks = [];
    this.parsers = [];
  }
};
var Line = class {
  constructor() {
    this.text = "";
    this.baseIndent = 0;
    this.basePos = 0;
    this.depth = 0;
    this.markers = [];
    this.pos = 0;
    this.indent = 0;
    this.next = -1;
  }
  /**
  @internal
  */
  forward() {
    if (this.basePos > this.pos)
      this.forwardInner();
  }
  /**
  @internal
  */
  forwardInner() {
    let newPos = this.skipSpace(this.basePos);
    this.indent = this.countIndent(newPos, this.pos, this.indent);
    this.pos = newPos;
    this.next = newPos == this.text.length ? -1 : this.text.charCodeAt(newPos);
  }
  /**
  Skip whitespace after the given position, return the position of
  the next non-space character or the end of the line if there's
  only space after `from`.
  */
  skipSpace(from) {
    return skipSpace(this.text, from);
  }
  /**
  @internal
  */
  reset(text) {
    this.text = text;
    this.baseIndent = this.basePos = this.pos = this.indent = 0;
    this.forwardInner();
    this.depth = 1;
    while (this.markers.length)
      this.markers.pop();
  }
  /**
  Move the line's base position forward to the given position.
  This should only be called by composite [block
  parsers](#BlockParser.parse) or [markup skipping
  functions](#NodeSpec.composite).
  */
  moveBase(to) {
    this.basePos = to;
    this.baseIndent = this.countIndent(to, this.pos, this.indent);
  }
  /**
  Move the line's base position forward to the given _column_.
  */
  moveBaseColumn(indent) {
    this.baseIndent = indent;
    this.basePos = this.findColumn(indent);
  }
  /**
  Store a composite-block-level marker. Should be called from
  [markup skipping functions](#NodeSpec.composite) when they
  consume any non-whitespace characters.
  */
  addMarker(elt2) {
    this.markers.push(elt2);
  }
  /**
  Find the column position at `to`, optionally starting at a given
  position and column.
  */
  countIndent(to, from = 0, indent = 0) {
    for (let i = from; i < to; i++)
      indent += this.text.charCodeAt(i) == 9 ? 4 - indent % 4 : 1;
    return indent;
  }
  /**
  Find the position corresponding to the given column.
  */
  findColumn(goal) {
    let i = 0;
    for (let indent = 0; i < this.text.length && indent < goal; i++)
      indent += this.text.charCodeAt(i) == 9 ? 4 - indent % 4 : 1;
    return i;
  }
  /**
  @internal
  */
  scrub() {
    if (!this.baseIndent)
      return this.text;
    let result = "";
    for (let i = 0; i < this.basePos; i++)
      result += " ";
    return result + this.text.slice(this.basePos);
  }
};
function skipForList(bl, cx, line) {
  if (line.pos == line.text.length || bl != cx.block && line.indent >= cx.stack[line.depth + 1].value + line.baseIndent)
    return true;
  if (line.indent >= line.baseIndent + 4)
    return false;
  let size = (bl.type == Type.OrderedList ? isOrderedList : isBulletList)(line, cx, false);
  return size > 0 && (bl.type != Type.BulletList || isHorizontalRule(line, cx, false) < 0) && line.text.charCodeAt(line.pos + size - 1) == bl.value;
}
var DefaultSkipMarkup = {
  [Type.Blockquote](bl, cx, line) {
    if (line.next != 62)
      return false;
    line.markers.push(elt(Type.QuoteMark, cx.lineStart + line.pos, cx.lineStart + line.pos + 1));
    line.moveBase(line.pos + (space(line.text.charCodeAt(line.pos + 1)) ? 2 : 1));
    bl.end = cx.lineStart + line.text.length;
    return true;
  },
  [Type.ListItem](bl, _cx, line) {
    if (line.next < 0 ? bl.blankFirstLine && bl.children.length == 1 : line.indent < line.baseIndent + bl.value)
      return false;
    line.moveBaseColumn(line.baseIndent + bl.value);
    return true;
  },
  [Type.OrderedList]: skipForList,
  [Type.BulletList]: skipForList,
  [Type.Document]() {
    return true;
  }
};
function space(ch) {
  return ch == 32 || ch == 9 || ch == 10 || ch == 13;
}
function skipSpace(line, i = 0) {
  while (i < line.length && space(line.charCodeAt(i)))
    i++;
  return i;
}
function skipSpaceBack(line, i, to) {
  while (i > to && space(line.charCodeAt(i - 1)))
    i--;
  return i;
}
function isFencedCode(line) {
  if (line.next != 96 && line.next != 126)
    return -1;
  let pos = line.pos + 1;
  while (pos < line.text.length && line.text.charCodeAt(pos) == line.next)
    pos++;
  if (pos < line.pos + 3)
    return -1;
  if (line.next == 96) {
    for (let i = pos; i < line.text.length; i++)
      if (line.text.charCodeAt(i) == 96)
        return -1;
  }
  return pos;
}
function isBlockquote(line) {
  return line.next != 62 ? -1 : line.text.charCodeAt(line.pos + 1) == 32 ? 2 : 1;
}
function isHorizontalRule(line, cx, breaking) {
  if (line.next != 42 && line.next != 45 && line.next != 95)
    return -1;
  let count = 1;
  for (let pos = line.pos + 1; pos < line.text.length; pos++) {
    let ch = line.text.charCodeAt(pos);
    if (ch == line.next)
      count++;
    else if (!space(ch))
      return -1;
  }
  if (breaking && line.next == 45 && isSetextUnderline(line) > -1 && line.depth == cx.stack.length && cx.parser.leafBlockParsers.indexOf(DefaultLeafBlocks.SetextHeading) > -1)
    return -1;
  return count < 3 ? -1 : 1;
}
function inList(cx, type) {
  for (let i = cx.stack.length - 1; i >= 0; i--)
    if (cx.stack[i].type == type)
      return true;
  return false;
}
function isBulletList(line, cx, breaking) {
  return (line.next == 45 || line.next == 43 || line.next == 42) && (line.pos == line.text.length - 1 || space(line.text.charCodeAt(line.pos + 1))) && (!breaking || inList(cx, Type.BulletList) || line.skipSpace(line.pos + 2) < line.text.length) ? 1 : -1;
}
function isOrderedList(line, cx, breaking) {
  let pos = line.pos, next = line.next;
  for (; ; ) {
    if (next >= 48 && next <= 57)
      pos++;
    else
      break;
    if (pos == line.text.length)
      return -1;
    next = line.text.charCodeAt(pos);
  }
  if (pos == line.pos || pos > line.pos + 9 || next != 46 && next != 41 || pos < line.text.length - 1 && !space(line.text.charCodeAt(pos + 1)) || breaking && !inList(cx, Type.OrderedList) && (line.skipSpace(pos + 1) == line.text.length || pos > line.pos + 1 || line.next != 49))
    return -1;
  return pos + 1 - line.pos;
}
function isAtxHeading(line) {
  if (line.next != 35)
    return -1;
  let pos = line.pos + 1;
  while (pos < line.text.length && line.text.charCodeAt(pos) == 35)
    pos++;
  if (pos < line.text.length && !space(line.text.charCodeAt(pos)))
    return -1;
  let size = pos - line.pos;
  return size > 6 ? -1 : size;
}
function isSetextUnderline(line) {
  if (line.next != 45 && line.next != 61 || line.indent >= line.baseIndent + 4)
    return -1;
  let pos = line.pos + 1;
  while (pos < line.text.length && line.text.charCodeAt(pos) == line.next)
    pos++;
  let end = pos;
  while (pos < line.text.length && space(line.text.charCodeAt(pos)))
    pos++;
  return pos == line.text.length ? end : -1;
}
var EmptyLine = /^[ \t]*$/;
var CommentEnd = /-->/;
var ProcessingEnd = /\?>/;
var HTMLBlockStyle = [
  [/^<(?:script|pre|style|textarea)(?:\s|>|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^\s*<!--/, CommentEnd],
  [/^\s*<\?/, ProcessingEnd],
  [/^\s*<![A-Z]/, />/],
  [/^\s*<!\[CDATA\[/, /\]\]>/],
  [/^\s*<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h1|h2|h3|h4|h5|h6|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|source|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$)/i, EmptyLine],
  [/^\s*(?:<\/[a-z][\w-]*\s*>|<[a-z][\w-]*(\s+[a-z:_][\w-.]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*>)\s*$/i, EmptyLine]
];
function isHTMLBlock(line, _cx, breaking) {
  if (line.next != 60)
    return -1;
  let rest = line.text.slice(line.pos);
  for (let i = 0, e = HTMLBlockStyle.length - (breaking ? 1 : 0); i < e; i++)
    if (HTMLBlockStyle[i][0].test(rest))
      return i;
  return -1;
}
function getListIndent(line, pos) {
  let indentAfter = line.countIndent(pos, line.pos, line.indent);
  let skipped = line.skipSpace(pos);
  let indented = line.countIndent(skipped, pos, indentAfter);
  return indented >= indentAfter + 5 || skipped == line.text.length ? indentAfter + 1 : indented;
}
function addCodeText(marks, from, to) {
  let last = marks.length - 1;
  if (last >= 0 && marks[last].to == from && marks[last].type == Type.CodeText)
    marks[last].to = to;
  else
    marks.push(elt(Type.CodeText, from, to));
}
var DefaultBlockParsers = {
  LinkReference: void 0,
  IndentedCode(cx, line) {
    let base = line.baseIndent + 4;
    if (line.indent < base)
      return false;
    let start = line.findColumn(base);
    let from = cx.lineStart + start, to = cx.lineStart + line.text.length;
    let marks = [], pendingMarks = [];
    addCodeText(marks, from, to);
    while (cx.nextLine() && line.depth >= cx.stack.length) {
      if (line.pos == line.text.length) {
        addCodeText(pendingMarks, cx.lineStart - 1, cx.lineStart);
        for (let m of line.markers)
          pendingMarks.push(m);
      } else if (line.indent < base) {
        break;
      } else {
        if (pendingMarks.length) {
          for (let m of pendingMarks) {
            if (m.type == Type.CodeText)
              addCodeText(marks, m.from, m.to);
            else
              marks.push(m);
          }
          pendingMarks = [];
        }
        addCodeText(marks, cx.lineStart - 1, cx.lineStart);
        for (let m of line.markers)
          marks.push(m);
        to = cx.lineStart + line.text.length;
        let codeStart = cx.lineStart + line.findColumn(line.baseIndent + 4);
        if (codeStart < to)
          addCodeText(marks, codeStart, to);
      }
    }
    if (pendingMarks.length) {
      pendingMarks = pendingMarks.filter((m) => m.type != Type.CodeText);
      if (pendingMarks.length)
        line.markers = pendingMarks.concat(line.markers);
    }
    cx.addNode(cx.buffer.writeElements(marks, -from).finish(Type.CodeBlock, to - from), from);
    return true;
  },
  FencedCode(cx, line) {
    let fenceEnd = isFencedCode(line);
    if (fenceEnd < 0)
      return false;
    let from = cx.lineStart + line.pos, ch = line.next, len = fenceEnd - line.pos;
    let infoFrom = line.skipSpace(fenceEnd), infoTo = skipSpaceBack(line.text, line.text.length, infoFrom);
    let marks = [elt(Type.CodeMark, from, from + len)];
    if (infoFrom < infoTo)
      marks.push(elt(Type.CodeInfo, cx.lineStart + infoFrom, cx.lineStart + infoTo));
    for (let first = true, empty = true, hasLine = false; cx.nextLine() && line.depth >= cx.stack.length; first = false) {
      let i = line.pos;
      if (line.indent - line.baseIndent < 4)
        while (i < line.text.length && line.text.charCodeAt(i) == ch)
          i++;
      if (i - line.pos >= len && line.skipSpace(i) == line.text.length) {
        for (let m of line.markers)
          marks.push(m);
        if (empty && hasLine)
          addCodeText(marks, cx.lineStart - 1, cx.lineStart);
        marks.push(elt(Type.CodeMark, cx.lineStart + line.pos, cx.lineStart + i));
        cx.nextLine();
        break;
      } else {
        hasLine = true;
        if (!first) {
          addCodeText(marks, cx.lineStart - 1, cx.lineStart);
          empty = false;
        }
        for (let m of line.markers)
          marks.push(m);
        let textStart = cx.lineStart + line.basePos, textEnd = cx.lineStart + line.text.length;
        if (textStart < textEnd) {
          addCodeText(marks, textStart, textEnd);
          empty = false;
        }
      }
    }
    cx.addNode(cx.buffer.writeElements(marks, -from).finish(Type.FencedCode, cx.prevLineEnd() - from), from);
    return true;
  },
  Blockquote(cx, line) {
    let size = isBlockquote(line);
    if (size < 0)
      return false;
    cx.startContext(Type.Blockquote, line.pos);
    cx.addNode(Type.QuoteMark, cx.lineStart + line.pos, cx.lineStart + line.pos + 1);
    line.moveBase(line.pos + size);
    return null;
  },
  HorizontalRule(cx, line) {
    if (isHorizontalRule(line, cx, false) < 0)
      return false;
    let from = cx.lineStart + line.pos;
    cx.nextLine();
    cx.addNode(Type.HorizontalRule, from);
    return true;
  },
  BulletList(cx, line) {
    let size = isBulletList(line, cx, false);
    if (size < 0)
      return false;
    if (cx.block.type != Type.BulletList)
      cx.startContext(Type.BulletList, line.basePos, line.next);
    let newBase = getListIndent(line, line.pos + 1);
    cx.startContext(Type.ListItem, line.basePos, newBase - line.baseIndent);
    cx.addNode(Type.ListMark, cx.lineStart + line.pos, cx.lineStart + line.pos + size);
    line.moveBaseColumn(newBase);
    cx.block.blankFirstLine = newBase >= line.text.length;
    return null;
  },
  OrderedList(cx, line) {
    let size = isOrderedList(line, cx, false);
    if (size < 0)
      return false;
    if (cx.block.type != Type.OrderedList)
      cx.startContext(Type.OrderedList, line.basePos, line.text.charCodeAt(line.pos + size - 1));
    let newBase = getListIndent(line, line.pos + size);
    cx.startContext(Type.ListItem, line.basePos, newBase - line.baseIndent);
    cx.addNode(Type.ListMark, cx.lineStart + line.pos, cx.lineStart + line.pos + size);
    line.moveBaseColumn(newBase);
    cx.block.blankFirstLine = newBase == line.text.length;
    return null;
  },
  ATXHeading(cx, line) {
    let size = isAtxHeading(line);
    if (size < 0)
      return false;
    let off = line.pos, from = cx.lineStart + off;
    let endOfSpace = skipSpaceBack(line.text, line.text.length, off), after = endOfSpace;
    while (after > off && line.text.charCodeAt(after - 1) == line.next)
      after--;
    if (after == endOfSpace || after == off || !space(line.text.charCodeAt(after - 1)))
      after = line.text.length;
    let buf = cx.buffer.write(Type.HeaderMark, 0, size).writeElements(cx.parser.parseInline(line.text.slice(off + size + 1, after), from + size + 1), -from);
    if (after < line.text.length)
      buf.write(Type.HeaderMark, after - off, endOfSpace - off);
    let node = buf.finish(Type.ATXHeading1 - 1 + size, line.text.length - off);
    cx.nextLine();
    cx.addNode(node, from);
    return true;
  },
  HTMLBlock(cx, line) {
    let type = isHTMLBlock(line, cx, false);
    if (type < 0)
      return false;
    let from = cx.lineStart + line.pos, end = HTMLBlockStyle[type][1];
    let marks = [], trailing = end != EmptyLine;
    while (!end.test(line.text) && cx.nextLine()) {
      if (line.depth < cx.stack.length) {
        trailing = false;
        break;
      }
      for (let m of line.markers)
        marks.push(m);
    }
    if (trailing)
      cx.nextLine();
    let nodeType = end == CommentEnd ? Type.CommentBlock : end == ProcessingEnd ? Type.ProcessingInstructionBlock : Type.HTMLBlock;
    let to = cx.prevLineEnd();
    cx.addNode(cx.buffer.writeElements(marks, -from).finish(nodeType, to - from), from);
    return true;
  },
  SetextHeading: void 0
  // Specifies relative precedence for block-continue function
};
var LinkReferenceParser = class {
  constructor(leaf) {
    this.stage = 0;
    this.elts = [];
    this.pos = 0;
    this.start = leaf.start;
    this.advance(leaf.content);
  }
  nextLine(cx, line, leaf) {
    if (this.stage == -1)
      return false;
    let content2 = leaf.content + "\n" + line.scrub();
    let finish = this.advance(content2);
    if (finish > -1 && finish < content2.length)
      return this.complete(cx, leaf, finish);
    return false;
  }
  finish(cx, leaf) {
    if ((this.stage == 2 || this.stage == 3) && skipSpace(leaf.content, this.pos) == leaf.content.length)
      return this.complete(cx, leaf, leaf.content.length);
    return false;
  }
  complete(cx, leaf, len) {
    cx.addLeafElement(leaf, elt(Type.LinkReference, this.start, this.start + len, this.elts));
    return true;
  }
  nextStage(elt2) {
    if (elt2) {
      this.pos = elt2.to - this.start;
      this.elts.push(elt2);
      this.stage++;
      return true;
    }
    if (elt2 === false)
      this.stage = -1;
    return false;
  }
  advance(content2) {
    for (; ; ) {
      if (this.stage == -1) {
        return -1;
      } else if (this.stage == 0) {
        if (!this.nextStage(parseLinkLabel(content2, this.pos, this.start, true)))
          return -1;
        if (content2.charCodeAt(this.pos) != 58)
          return this.stage = -1;
        this.elts.push(elt(Type.LinkMark, this.pos + this.start, this.pos + this.start + 1));
        this.pos++;
      } else if (this.stage == 1) {
        if (!this.nextStage(parseURL(content2, skipSpace(content2, this.pos), this.start)))
          return -1;
      } else if (this.stage == 2) {
        let skip = skipSpace(content2, this.pos), end = 0;
        if (skip > this.pos) {
          let title2 = parseLinkTitle(content2, skip, this.start);
          if (title2) {
            let titleEnd = lineEnd(content2, title2.to - this.start);
            if (titleEnd > 0) {
              this.nextStage(title2);
              end = titleEnd;
            }
          }
        }
        if (!end)
          end = lineEnd(content2, this.pos);
        return end > 0 && end < content2.length ? end : -1;
      } else {
        return lineEnd(content2, this.pos);
      }
    }
  }
};
function lineEnd(text, pos) {
  for (; pos < text.length; pos++) {
    let next = text.charCodeAt(pos);
    if (next == 10)
      break;
    if (!space(next))
      return -1;
  }
  return pos;
}
var SetextHeadingParser = class {
  nextLine(cx, line, leaf) {
    let underline = line.depth < cx.stack.length ? -1 : isSetextUnderline(line);
    let next = line.next;
    if (underline < 0)
      return false;
    let underlineMark = elt(Type.HeaderMark, cx.lineStart + line.pos, cx.lineStart + underline);
    cx.nextLine();
    cx.addLeafElement(leaf, elt(next == 61 ? Type.SetextHeading1 : Type.SetextHeading2, leaf.start, cx.prevLineEnd(), [
      ...cx.parser.parseInline(leaf.content, leaf.start),
      underlineMark
    ]));
    return true;
  }
  finish() {
    return false;
  }
};
var DefaultLeafBlocks = {
  LinkReference(_, leaf) {
    return leaf.content.charCodeAt(0) == 91 ? new LinkReferenceParser(leaf) : null;
  },
  SetextHeading() {
    return new SetextHeadingParser();
  }
};
var DefaultEndLeaf = [
  (_, line) => isAtxHeading(line) >= 0,
  (_, line) => isFencedCode(line) >= 0,
  (_, line) => isBlockquote(line) >= 0,
  (p, line) => isBulletList(line, p, true) >= 0,
  (p, line) => isOrderedList(line, p, true) >= 0,
  (p, line) => isHorizontalRule(line, p, true) >= 0,
  (p, line) => isHTMLBlock(line, p, true) >= 0
];
var scanLineResult = { text: "", end: 0 };
var BlockContext = class {
  /**
  @internal
  */
  constructor(parser2, input2, fragments, ranges) {
    this.parser = parser2;
    this.input = input2;
    this.ranges = ranges;
    this.line = new Line();
    this.atEnd = false;
    this.reusePlaceholders = /* @__PURE__ */ new Map();
    this.stoppedAt = null;
    this.rangeI = 0;
    this.to = ranges[ranges.length - 1].to;
    this.lineStart = this.absoluteLineStart = this.absoluteLineEnd = ranges[0].from;
    this.block = CompositeBlock.create(Type.Document, 0, this.lineStart, 0, 0);
    this.stack = [this.block];
    this.fragments = fragments.length ? new FragmentCursor(fragments, input2) : null;
    this.readLine();
  }
  get parsedPos() {
    return this.absoluteLineStart;
  }
  advance() {
    if (this.stoppedAt != null && this.absoluteLineStart > this.stoppedAt)
      return this.finish();
    let { line } = this;
    for (; ; ) {
      for (let markI = 0; ; ) {
        let next = line.depth < this.stack.length ? this.stack[this.stack.length - 1] : null;
        while (markI < line.markers.length && (!next || line.markers[markI].from < next.end)) {
          let mark = line.markers[markI++];
          this.addNode(mark.type, mark.from, mark.to);
        }
        if (!next)
          break;
        this.finishContext();
      }
      if (line.pos < line.text.length)
        break;
      if (!this.nextLine())
        return this.finish();
    }
    if (this.fragments && this.reuseFragment(line.basePos))
      return null;
    start: for (; ; ) {
      for (let type of this.parser.blockParsers)
        if (type) {
          let result = type(this, line);
          if (result != false) {
            if (result == true)
              return null;
            line.forward();
            continue start;
          }
        }
      break;
    }
    if (line.pos == line.text.length)
      return this.nextLine() ? null : this.finish();
    let leaf = new LeafBlock(this.lineStart + line.pos, line.text.slice(line.pos));
    for (let parse of this.parser.leafBlockParsers)
      if (parse) {
        let parser2 = parse(this, leaf);
        if (parser2)
          leaf.parsers.push(parser2);
      }
    lines: while (this.nextLine()) {
      if (line.pos == line.text.length)
        break;
      if (line.indent < line.baseIndent + 4) {
        for (let stop of this.parser.endLeafBlock)
          if (stop(this, line, leaf))
            break lines;
      }
      for (let parser2 of leaf.parsers)
        if (parser2.nextLine(this, line, leaf))
          return null;
      leaf.content += "\n" + line.scrub();
      for (let m of line.markers)
        leaf.marks.push(m);
    }
    this.finishLeaf(leaf);
    return null;
  }
  stopAt(pos) {
    if (this.stoppedAt != null && this.stoppedAt < pos)
      throw new RangeError("Can't move stoppedAt forward");
    this.stoppedAt = pos;
  }
  reuseFragment(start) {
    if (!this.fragments.moveTo(this.absoluteLineStart + start, this.absoluteLineStart) || !this.fragments.matches(this.block.hash))
      return false;
    let taken = this.fragments.takeNodes(this);
    if (!taken)
      return false;
    this.absoluteLineStart += taken;
    this.lineStart = toRelative(this.absoluteLineStart, this.ranges);
    this.moveRangeI();
    if (this.absoluteLineStart < this.to) {
      this.lineStart++;
      this.absoluteLineStart++;
      this.readLine();
    } else {
      this.atEnd = true;
      this.readLine();
    }
    return true;
  }
  /**
  The number of parent blocks surrounding the current block.
  */
  get depth() {
    return this.stack.length;
  }
  /**
  Get the type of the parent block at the given depth. When no
  depth is passed, return the type of the innermost parent.
  */
  parentType(depth = this.depth - 1) {
    return this.parser.nodeSet.types[this.stack[depth].type];
  }
  /**
  Move to the next input line. This should only be called by
  (non-composite) [block parsers](#BlockParser.parse) that consume
  the line directly, or leaf block parser
  [`nextLine`](#LeafBlockParser.nextLine) methods when they
  consume the current line (and return true).
  */
  nextLine() {
    this.lineStart += this.line.text.length;
    if (this.absoluteLineEnd >= this.to) {
      this.absoluteLineStart = this.absoluteLineEnd;
      this.atEnd = true;
      this.readLine();
      return false;
    } else {
      this.lineStart++;
      this.absoluteLineStart = this.absoluteLineEnd + 1;
      this.moveRangeI();
      this.readLine();
      return true;
    }
  }
  /**
  Retrieve the text of the line after the current one, without
  actually moving the context's current line forward.
  */
  peekLine() {
    return this.scanLine(this.absoluteLineEnd + 1).text;
  }
  moveRangeI() {
    while (this.rangeI < this.ranges.length - 1 && this.absoluteLineStart >= this.ranges[this.rangeI].to) {
      this.rangeI++;
      this.absoluteLineStart = Math.max(this.absoluteLineStart, this.ranges[this.rangeI].from);
    }
  }
  /**
  @internal
  Collect the text for the next line.
  */
  scanLine(start) {
    let r = scanLineResult;
    r.end = start;
    if (start >= this.to) {
      r.text = "";
    } else {
      r.text = this.lineChunkAt(start);
      r.end += r.text.length;
      if (this.ranges.length > 1) {
        let textOffset = this.absoluteLineStart, rangeI = this.rangeI;
        while (this.ranges[rangeI].to < r.end) {
          rangeI++;
          let nextFrom = this.ranges[rangeI].from;
          let after = this.lineChunkAt(nextFrom);
          r.end = nextFrom + after.length;
          r.text = r.text.slice(0, this.ranges[rangeI - 1].to - textOffset) + after;
          textOffset = r.end - r.text.length;
        }
      }
    }
    return r;
  }
  /**
  @internal
  Populate this.line with the content of the next line. Skip
  leading characters covered by composite blocks.
  */
  readLine() {
    let { line } = this, { text, end } = this.scanLine(this.absoluteLineStart);
    this.absoluteLineEnd = end;
    line.reset(text);
    for (; line.depth < this.stack.length; line.depth++) {
      let cx = this.stack[line.depth], handler = this.parser.skipContextMarkup[cx.type];
      if (!handler)
        throw new Error("Unhandled block context " + Type[cx.type]);
      let marks = this.line.markers.length;
      if (!handler(cx, this, line)) {
        if (this.line.markers.length > marks)
          cx.end = this.line.markers[this.line.markers.length - 1].to;
        line.forward();
        break;
      }
      line.forward();
    }
  }
  lineChunkAt(pos) {
    let next = this.input.chunk(pos), text;
    if (!this.input.lineChunks) {
      let eol = next.indexOf("\n");
      text = eol < 0 ? next : next.slice(0, eol);
    } else {
      text = next == "\n" ? "" : next;
    }
    return pos + text.length > this.to ? text.slice(0, this.to - pos) : text;
  }
  /**
  The end position of the previous line.
  */
  prevLineEnd() {
    return this.atEnd ? this.lineStart : this.lineStart - 1;
  }
  /**
  @internal
  */
  startContext(type, start, value = 0) {
    this.block = CompositeBlock.create(type, value, this.lineStart + start, this.block.hash, this.lineStart + this.line.text.length);
    this.stack.push(this.block);
  }
  /**
  Start a composite block. Should only be called from [block
  parser functions](#BlockParser.parse) that return null.
  */
  startComposite(type, start, value = 0) {
    this.startContext(this.parser.getNodeType(type), start, value);
  }
  /**
  @internal
  */
  addNode(block, from, to) {
    if (typeof block == "number")
      block = new Tree(this.parser.nodeSet.types[block], none, none, (to !== null && to !== void 0 ? to : this.prevLineEnd()) - from);
    this.block.addChild(block, from - this.block.from);
  }
  /**
  Add a block element. Can be called by [block
  parsers](#BlockParser.parse).
  */
  addElement(elt2) {
    this.block.addChild(elt2.toTree(this.parser.nodeSet), elt2.from - this.block.from);
  }
  /**
  Add a block element from a [leaf parser](#LeafBlockParser). This
  makes sure any extra composite block markup (such as blockquote
  markers) inside the block are also added to the syntax tree.
  */
  addLeafElement(leaf, elt2) {
    this.addNode(this.buffer.writeElements(injectMarks(elt2.children, leaf.marks), -elt2.from).finish(elt2.type, elt2.to - elt2.from), elt2.from);
  }
  /**
  @internal
  */
  finishContext() {
    let cx = this.stack.pop();
    let top = this.stack[this.stack.length - 1];
    top.addChild(cx.toTree(this.parser.nodeSet), cx.from - top.from);
    this.block = top;
  }
  finish() {
    while (this.stack.length > 1)
      this.finishContext();
    return this.addGaps(this.block.toTree(this.parser.nodeSet, this.lineStart));
  }
  addGaps(tree) {
    return this.ranges.length > 1 ? injectGaps(this.ranges, 0, tree.topNode, this.ranges[0].from, this.reusePlaceholders) : tree;
  }
  /**
  @internal
  */
  finishLeaf(leaf) {
    for (let parser2 of leaf.parsers)
      if (parser2.finish(this, leaf))
        return;
    let inline = injectMarks(this.parser.parseInline(leaf.content, leaf.start), leaf.marks);
    this.addNode(this.buffer.writeElements(inline, -leaf.start).finish(Type.Paragraph, leaf.content.length), leaf.start);
  }
  elt(type, from, to, children) {
    if (typeof type == "string")
      return elt(this.parser.getNodeType(type), from, to, children);
    return new TreeElement(type, from);
  }
  /**
  @internal
  */
  get buffer() {
    return new Buffer2(this.parser.nodeSet);
  }
};
function injectGaps(ranges, rangeI, tree, offset, dummies) {
  let rangeEnd = ranges[rangeI].to;
  let children = [], positions = [], start = tree.from + offset;
  function movePastNext(upto, inclusive) {
    while (inclusive ? upto >= rangeEnd : upto > rangeEnd) {
      let size = ranges[rangeI + 1].from - rangeEnd;
      offset += size;
      upto += size;
      rangeI++;
      rangeEnd = ranges[rangeI].to;
    }
  }
  for (let ch = tree.firstChild; ch; ch = ch.nextSibling) {
    movePastNext(ch.from + offset, true);
    let from = ch.from + offset, node, reuse = dummies.get(ch.tree);
    if (reuse) {
      node = reuse;
    } else if (ch.to + offset > rangeEnd) {
      node = injectGaps(ranges, rangeI, ch, offset, dummies);
      movePastNext(ch.to + offset, false);
    } else {
      node = ch.toTree();
    }
    children.push(node);
    positions.push(from - start);
  }
  movePastNext(tree.to + offset, false);
  return new Tree(tree.type, children, positions, tree.to + offset - start, tree.tree ? tree.tree.propValues : void 0);
}
var MarkdownParser = class _MarkdownParser extends Parser {
  /**
  @internal
  */
  constructor(nodeSet, blockParsers, leafBlockParsers, blockNames, endLeafBlock, skipContextMarkup, inlineParsers, inlineNames, wrappers) {
    super();
    this.nodeSet = nodeSet;
    this.blockParsers = blockParsers;
    this.leafBlockParsers = leafBlockParsers;
    this.blockNames = blockNames;
    this.endLeafBlock = endLeafBlock;
    this.skipContextMarkup = skipContextMarkup;
    this.inlineParsers = inlineParsers;
    this.inlineNames = inlineNames;
    this.wrappers = wrappers;
    this.nodeTypes = /* @__PURE__ */ Object.create(null);
    for (let t2 of nodeSet.types)
      this.nodeTypes[t2.name] = t2.id;
  }
  createParse(input2, fragments, ranges) {
    let parse = new BlockContext(this, input2, fragments, ranges);
    for (let w of this.wrappers)
      parse = w(parse, input2, fragments, ranges);
    return parse;
  }
  /**
  Reconfigure the parser.
  */
  configure(spec) {
    let config = resolveConfig(spec);
    if (!config)
      return this;
    let { nodeSet, skipContextMarkup } = this;
    let blockParsers = this.blockParsers.slice(), leafBlockParsers = this.leafBlockParsers.slice(), blockNames = this.blockNames.slice(), inlineParsers = this.inlineParsers.slice(), inlineNames = this.inlineNames.slice(), endLeafBlock = this.endLeafBlock.slice(), wrappers = this.wrappers;
    if (nonEmpty(config.defineNodes)) {
      skipContextMarkup = Object.assign({}, skipContextMarkup);
      let nodeTypes2 = nodeSet.types.slice(), styles;
      for (let s of config.defineNodes) {
        let { name: name2, block, composite, style } = typeof s == "string" ? { name: s } : s;
        if (nodeTypes2.some((t2) => t2.name == name2))
          continue;
        if (composite)
          skipContextMarkup[nodeTypes2.length] = (bl, cx, line) => composite(cx, line, bl.value);
        let id = nodeTypes2.length;
        let group = composite ? ["Block", "BlockContext"] : !block ? void 0 : id >= Type.ATXHeading1 && id <= Type.SetextHeading2 ? ["Block", "LeafBlock", "Heading"] : ["Block", "LeafBlock"];
        nodeTypes2.push(NodeType.define({
          id,
          name: name2,
          props: group && [[NodeProp.group, group]]
        }));
        if (style) {
          if (!styles)
            styles = {};
          if (Array.isArray(style) || style instanceof Tag)
            styles[name2] = style;
          else
            Object.assign(styles, style);
        }
      }
      nodeSet = new NodeSet(nodeTypes2);
      if (styles)
        nodeSet = nodeSet.extend(styleTags(styles));
    }
    if (nonEmpty(config.props))
      nodeSet = nodeSet.extend(...config.props);
    if (nonEmpty(config.remove)) {
      for (let rm of config.remove) {
        let block = this.blockNames.indexOf(rm), inline = this.inlineNames.indexOf(rm);
        if (block > -1)
          blockParsers[block] = leafBlockParsers[block] = void 0;
        if (inline > -1)
          inlineParsers[inline] = void 0;
      }
    }
    if (nonEmpty(config.parseBlock)) {
      for (let spec2 of config.parseBlock) {
        let found = blockNames.indexOf(spec2.name);
        if (found > -1) {
          blockParsers[found] = spec2.parse;
          leafBlockParsers[found] = spec2.leaf;
        } else {
          let pos = spec2.before ? findName(blockNames, spec2.before) : spec2.after ? findName(blockNames, spec2.after) + 1 : blockNames.length - 1;
          blockParsers.splice(pos, 0, spec2.parse);
          leafBlockParsers.splice(pos, 0, spec2.leaf);
          blockNames.splice(pos, 0, spec2.name);
        }
        if (spec2.endLeaf)
          endLeafBlock.push(spec2.endLeaf);
      }
    }
    if (nonEmpty(config.parseInline)) {
      for (let spec2 of config.parseInline) {
        let found = inlineNames.indexOf(spec2.name);
        if (found > -1) {
          inlineParsers[found] = spec2.parse;
        } else {
          let pos = spec2.before ? findName(inlineNames, spec2.before) : spec2.after ? findName(inlineNames, spec2.after) + 1 : inlineNames.length - 1;
          inlineParsers.splice(pos, 0, spec2.parse);
          inlineNames.splice(pos, 0, spec2.name);
        }
      }
    }
    if (config.wrap)
      wrappers = wrappers.concat(config.wrap);
    return new _MarkdownParser(nodeSet, blockParsers, leafBlockParsers, blockNames, endLeafBlock, skipContextMarkup, inlineParsers, inlineNames, wrappers);
  }
  /**
  @internal
  */
  getNodeType(name2) {
    let found = this.nodeTypes[name2];
    if (found == null)
      throw new RangeError(`Unknown node type '${name2}'`);
    return found;
  }
  /**
  Parse the given piece of inline text at the given offset,
  returning an array of [`Element`](#Element) objects representing
  the inline content.
  */
  parseInline(text, offset) {
    let cx = new InlineContext(this, text, offset);
    outer: for (let pos = offset; pos < cx.end; ) {
      let next = cx.char(pos);
      for (let token of this.inlineParsers)
        if (token) {
          let result = token(cx, next, pos);
          if (result >= 0) {
            pos = result;
            continue outer;
          }
        }
      pos++;
    }
    return cx.resolveMarkers(0);
  }
};
function nonEmpty(a) {
  return a != null && a.length > 0;
}
function resolveConfig(spec) {
  if (!Array.isArray(spec))
    return spec;
  if (spec.length == 0)
    return null;
  let conf = resolveConfig(spec[0]);
  if (spec.length == 1)
    return conf;
  let rest = resolveConfig(spec.slice(1));
  if (!rest || !conf)
    return conf || rest;
  let conc = (a, b) => (a || none).concat(b || none);
  let wrapA = conf.wrap, wrapB = rest.wrap;
  return {
    props: conc(conf.props, rest.props),
    defineNodes: conc(conf.defineNodes, rest.defineNodes),
    parseBlock: conc(conf.parseBlock, rest.parseBlock),
    parseInline: conc(conf.parseInline, rest.parseInline),
    remove: conc(conf.remove, rest.remove),
    wrap: !wrapA ? wrapB : !wrapB ? wrapA : (inner, input2, fragments, ranges) => wrapA(wrapB(inner, input2, fragments, ranges), input2, fragments, ranges)
  };
}
function findName(names, name2) {
  let found = names.indexOf(name2);
  if (found < 0)
    throw new RangeError(`Position specified relative to unknown parser ${name2}`);
  return found;
}
var nodeTypes = [NodeType.none];
for (let i = 1, name2; name2 = Type[i]; i++) {
  nodeTypes[i] = NodeType.define({
    id: i,
    name: name2,
    props: i >= Type.Escape ? [] : [[NodeProp.group, i in DefaultSkipMarkup ? ["Block", "BlockContext"] : ["Block", "LeafBlock"]]],
    top: name2 == "Document"
  });
}
var none = [];
var Buffer2 = class {
  constructor(nodeSet) {
    this.nodeSet = nodeSet;
    this.content = [];
    this.nodes = [];
  }
  write(type, from, to, children = 0) {
    this.content.push(type, from, to, 4 + children * 4);
    return this;
  }
  writeElements(elts, offset = 0) {
    for (let e of elts)
      e.writeTo(this, offset);
    return this;
  }
  finish(type, length) {
    return Tree.build({
      buffer: this.content,
      nodeSet: this.nodeSet,
      reused: this.nodes,
      topID: type,
      length
    });
  }
};
var Element = class {
  /**
  @internal
  */
  constructor(type, from, to, children = none) {
    this.type = type;
    this.from = from;
    this.to = to;
    this.children = children;
  }
  /**
  @internal
  */
  writeTo(buf, offset) {
    let startOff = buf.content.length;
    buf.writeElements(this.children, offset);
    buf.content.push(this.type, this.from + offset, this.to + offset, buf.content.length + 4 - startOff);
  }
  /**
  @internal
  */
  toTree(nodeSet) {
    return new Buffer2(nodeSet).writeElements(this.children, -this.from).finish(this.type, this.to - this.from);
  }
};
var TreeElement = class {
  constructor(tree, from) {
    this.tree = tree;
    this.from = from;
  }
  get to() {
    return this.from + this.tree.length;
  }
  get type() {
    return this.tree.type.id;
  }
  get children() {
    return none;
  }
  writeTo(buf, offset) {
    buf.nodes.push(this.tree);
    buf.content.push(buf.nodes.length - 1, this.from + offset, this.to + offset, -1);
  }
  toTree() {
    return this.tree;
  }
};
function elt(type, from, to, children) {
  return new Element(type, from, to, children);
}
var EmphasisUnderscore = { resolve: "Emphasis", mark: "EmphasisMark" };
var EmphasisAsterisk = { resolve: "Emphasis", mark: "EmphasisMark" };
var LinkStart = {};
var ImageStart = {};
var InlineDelimiter = class {
  constructor(type, from, to, side, size = to - from) {
    this.type = type;
    this.from = from;
    this.to = to;
    this.side = side;
    this.size = size;
  }
};
var Escapable = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
var Punctuation = /[!"#$%&'()*+,\-.\/:;<=>?@\[\\\]^_`{|}~\xA1\u2010-\u2027]/;
try {
  Punctuation = new RegExp("[\\p{S}|\\p{P}]", "u");
} catch (_) {
}
var DefaultInline = {
  Escape(cx, next, start) {
    if (next != 92 || start == cx.end - 1)
      return -1;
    let escaped = cx.char(start + 1);
    for (let i = 0; i < Escapable.length; i++)
      if (Escapable.charCodeAt(i) == escaped)
        return cx.append(elt(Type.Escape, start, start + 2));
    return -1;
  },
  Entity(cx, next, start) {
    if (next != 38)
      return -1;
    let m = /^(?:#\d+|#x[a-f\d]+|\w+);/i.exec(cx.slice(start + 1, start + 31));
    return m ? cx.append(elt(Type.Entity, start, start + 1 + m[0].length)) : -1;
  },
  InlineCode(cx, next, start) {
    if (next != 96 || start && cx.char(start - 1) == 96)
      return -1;
    let pos = start + 1;
    while (pos < cx.end && cx.char(pos) == 96)
      pos++;
    let size = pos - start, curSize = 0;
    for (; pos < cx.end; pos++) {
      if (cx.char(pos) == 96) {
        curSize++;
        if (curSize == size && cx.char(pos + 1) != 96)
          return cx.append(elt(Type.InlineCode, start, pos + 1, [
            elt(Type.CodeMark, start, start + size),
            elt(Type.CodeMark, pos + 1 - size, pos + 1)
          ]));
      } else {
        curSize = 0;
      }
    }
    return -1;
  },
  HTMLTag(cx, next, start) {
    if (next != 60 || start == cx.end - 1)
      return -1;
    let after = cx.slice(start + 1, cx.end);
    let url = /^(?:[a-z][-\w+.]+:[^\s>]+|[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*)>/i.exec(after);
    if (url) {
      return cx.append(elt(Type.Autolink, start, start + 1 + url[0].length, [
        elt(Type.LinkMark, start, start + 1),
        // url[0] includes the closing bracket, so exclude it from this slice
        elt(Type.URL, start + 1, start + url[0].length),
        elt(Type.LinkMark, start + url[0].length, start + 1 + url[0].length)
      ]));
    }
    let comment2 = /^!--(?:-?>|[^]*?-->)/.exec(after);
    if (comment2)
      return cx.append(elt(Type.Comment, start, start + 1 + comment2[0].length));
    let procInst = /^\?[^]*?\?>/.exec(after);
    if (procInst)
      return cx.append(elt(Type.ProcessingInstruction, start, start + 1 + procInst[0].length));
    let m = /^(?:![A-Z][^]*?>|!\[CDATA\[[^]*?\]\]>|\/[a-zA-Z][\w-]*\s*>|[a-zA-Z][\w-]*(\s+[a-zA-Z:_][\w-.:]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>)/.exec(after);
    if (!m)
      return -1;
    return cx.append(elt(Type.HTMLTag, start, start + 1 + m[0].length));
  },
  Emphasis(cx, next, start) {
    if (next != 95 && next != 42)
      return -1;
    let pos = start + 1;
    while (cx.char(pos) == next)
      pos++;
    let before = cx.slice(start - 1, start), after = cx.slice(pos, pos + 1);
    let pBefore = Punctuation.test(before), pAfter = Punctuation.test(after);
    let sBefore = /\s|^$/.test(before), sAfter = /\s|^$/.test(after);
    let leftFlanking = !sAfter && (!pAfter || sBefore || pBefore);
    let rightFlanking = !sBefore && (!pBefore || sAfter || pAfter);
    let canOpen = leftFlanking && (next == 42 || !rightFlanking || pBefore);
    let canClose = rightFlanking && (next == 42 || !leftFlanking || pAfter);
    return cx.append(new InlineDelimiter(next == 95 ? EmphasisUnderscore : EmphasisAsterisk, start, pos, (canOpen ? 1 : 0) | (canClose ? 2 : 0)));
  },
  HardBreak(cx, next, start) {
    if (next == 92 && cx.char(start + 1) == 10)
      return cx.append(elt(Type.HardBreak, start, start + 2));
    if (next == 32) {
      let pos = start + 1;
      while (cx.char(pos) == 32)
        pos++;
      if (cx.char(pos) == 10 && pos >= start + 2)
        return cx.append(elt(Type.HardBreak, start, pos + 1));
    }
    return -1;
  },
  Link(cx, next, start) {
    return next == 91 ? cx.append(new InlineDelimiter(
      LinkStart,
      start,
      start + 1,
      1
      /* Mark.Open */
    )) : -1;
  },
  Image(cx, next, start) {
    return next == 33 && cx.char(start + 1) == 91 ? cx.append(new InlineDelimiter(
      ImageStart,
      start,
      start + 2,
      1
      /* Mark.Open */
    )) : -1;
  },
  LinkEnd(cx, next, start) {
    if (next != 93)
      return -1;
    for (let i = cx.parts.length - 1; i >= 0; i--) {
      let part = cx.parts[i];
      if (part instanceof InlineDelimiter && (part.type == LinkStart || part.type == ImageStart)) {
        if (!part.side || cx.skipSpace(part.to) == start && !/[(\[]/.test(cx.slice(start + 1, start + 2))) {
          cx.parts[i] = null;
          return -1;
        }
        let content2 = cx.takeContent(i);
        let link = cx.parts[i] = finishLink(cx, content2, part.type == LinkStart ? Type.Link : Type.Image, part.from, start + 1);
        if (part.type == LinkStart)
          for (let j = 0; j < i; j++) {
            let p = cx.parts[j];
            if (p instanceof InlineDelimiter && p.type == LinkStart)
              p.side = 0;
          }
        return link.to;
      }
    }
    return -1;
  }
};
function finishLink(cx, content2, type, start, startPos) {
  let { text } = cx, next = cx.char(startPos), endPos = startPos;
  content2.unshift(elt(Type.LinkMark, start, start + (type == Type.Image ? 2 : 1)));
  content2.push(elt(Type.LinkMark, startPos - 1, startPos));
  if (next == 40) {
    let pos = cx.skipSpace(startPos + 1);
    let dest = parseURL(text, pos - cx.offset, cx.offset), title2;
    if (dest) {
      pos = cx.skipSpace(dest.to);
      if (pos != dest.to) {
        title2 = parseLinkTitle(text, pos - cx.offset, cx.offset);
        if (title2)
          pos = cx.skipSpace(title2.to);
      }
    }
    if (cx.char(pos) == 41) {
      content2.push(elt(Type.LinkMark, startPos, startPos + 1));
      endPos = pos + 1;
      if (dest)
        content2.push(dest);
      if (title2)
        content2.push(title2);
      content2.push(elt(Type.LinkMark, pos, endPos));
    }
  } else if (next == 91) {
    let label2 = parseLinkLabel(text, startPos - cx.offset, cx.offset, false);
    if (label2) {
      content2.push(label2);
      endPos = label2.to;
    }
  }
  return elt(type, start, endPos, content2);
}
function parseURL(text, start, offset) {
  let next = text.charCodeAt(start);
  if (next == 60) {
    for (let pos = start + 1, esc = false; pos < text.length; pos++) {
      let ch = text.charCodeAt(pos);
      if (ch == 62 && !esc)
        return elt(Type.URL, start + offset, pos + 1 + offset);
      if (ch == 60 && !esc || ch == 10)
        return false;
      esc = ch == 92;
    }
    return null;
  } else {
    let depth = 0, pos = start;
    for (let escaped = false; pos < text.length; pos++) {
      let ch = text.charCodeAt(pos);
      if (space(ch)) {
        break;
      } else if (escaped) {
        escaped = false;
      } else if (ch == 40) {
        depth++;
      } else if (ch == 41) {
        if (!depth)
          break;
        depth--;
      } else if (ch == 92) {
        escaped = true;
      }
    }
    return pos > start ? elt(Type.URL, start + offset, pos + offset) : pos == text.length ? null : false;
  }
}
function parseLinkTitle(text, start, offset) {
  let next = text.charCodeAt(start);
  if (next != 39 && next != 34 && next != 40)
    return false;
  let end = next == 40 ? 41 : next;
  for (let pos = start + 1, escaped = false; pos < text.length; pos++) {
    let ch = text.charCodeAt(pos);
    if (escaped)
      escaped = false;
    else if (ch == end)
      return elt(Type.LinkTitle, start + offset, pos + 1 + offset);
    else if (ch == 92)
      escaped = true;
  }
  return null;
}
function parseLinkLabel(text, start, offset, requireNonWS) {
  for (let escaped = false, pos = start + 1, end = Math.min(text.length, pos + 999); pos < end; pos++) {
    let ch = text.charCodeAt(pos);
    if (escaped)
      escaped = false;
    else if (ch == 93)
      return requireNonWS ? false : elt(Type.LinkLabel, start + offset, pos + 1 + offset);
    else {
      if (requireNonWS && !space(ch))
        requireNonWS = false;
      if (ch == 91)
        return false;
      else if (ch == 92)
        escaped = true;
    }
  }
  return null;
}
var InlineContext = class {
  /**
  @internal
  */
  constructor(parser2, text, offset) {
    this.parser = parser2;
    this.text = text;
    this.offset = offset;
    this.parts = [];
  }
  /**
  Get the character code at the given (document-relative)
  position.
  */
  char(pos) {
    return pos >= this.end ? -1 : this.text.charCodeAt(pos - this.offset);
  }
  /**
  The position of the end of this inline section.
  */
  get end() {
    return this.offset + this.text.length;
  }
  /**
  Get a substring of this inline section. Again uses
  document-relative positions.
  */
  slice(from, to) {
    return this.text.slice(from - this.offset, to - this.offset);
  }
  /**
  @internal
  */
  append(elt2) {
    this.parts.push(elt2);
    return elt2.to;
  }
  /**
  Add a [delimiter](#DelimiterType) at this given position. `open`
  and `close` indicate whether this delimiter is opening, closing,
  or both. Returns the end of the delimiter, for convenient
  returning from [parse functions](#InlineParser.parse).
  */
  addDelimiter(type, from, to, open, close) {
    return this.append(new InlineDelimiter(type, from, to, (open ? 1 : 0) | (close ? 2 : 0)));
  }
  /**
  Returns true when there is an unmatched link or image opening
  token before the current position.
  */
  get hasOpenLink() {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      let part = this.parts[i];
      if (part instanceof InlineDelimiter && (part.type == LinkStart || part.type == ImageStart))
        return true;
    }
    return false;
  }
  /**
  Add an inline element. Returns the end of the element.
  */
  addElement(elt2) {
    return this.append(elt2);
  }
  /**
  Resolve markers between this.parts.length and from, wrapping matched markers in the
  appropriate node and updating the content of this.parts. @internal
  */
  resolveMarkers(from) {
    for (let i = from; i < this.parts.length; i++) {
      let close = this.parts[i];
      if (!(close instanceof InlineDelimiter && close.type.resolve && close.side & 2))
        continue;
      let emp = close.type == EmphasisUnderscore || close.type == EmphasisAsterisk;
      let closeSize = close.to - close.from;
      let open, j = i - 1;
      for (; j >= from; j--) {
        let part = this.parts[j];
        if (part instanceof InlineDelimiter && part.side & 1 && part.type == close.type && // Ignore emphasis delimiters where the character count doesn't match
        !(emp && (close.side & 1 || part.side & 2) && (part.size + close.size) % 3 == 0 && (part.size % 3 || close.size % 3))) {
          open = part;
          break;
        }
      }
      if (!open)
        continue;
      let type = close.type.resolve, content2 = [];
      let start = open.from, end = close.to;
      if (emp) {
        let size = Math.min(2, open.to - open.from, closeSize);
        start = open.to - size;
        end = close.from + size;
        type = size == 1 ? "Emphasis" : "StrongEmphasis";
      }
      if (open.type.mark)
        content2.push(this.elt(open.type.mark, start, open.to));
      for (let k = j + 1; k < i; k++) {
        if (this.parts[k] instanceof Element)
          content2.push(this.parts[k]);
        this.parts[k] = null;
      }
      if (close.type.mark)
        content2.push(this.elt(close.type.mark, close.from, end));
      let element = this.elt(type, start, end, content2);
      this.parts[j] = emp && open.from != start ? new InlineDelimiter(open.type, open.from, start, open.side, open.size) : null;
      let keep = this.parts[i] = emp && close.to != end ? new InlineDelimiter(close.type, end, close.to, close.side, close.size) : null;
      if (keep)
        this.parts.splice(i, 0, element);
      else
        this.parts[i] = element;
    }
    let result = [];
    for (let i = from; i < this.parts.length; i++) {
      let part = this.parts[i];
      if (part instanceof Element)
        result.push(part);
    }
    return result;
  }
  /**
  Find an opening delimiter of the given type. Returns `null` if
  no delimiter is found, or an index that can be passed to
  [`takeContent`](#InlineContext.takeContent) otherwise.
  */
  findOpeningDelimiter(type) {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      let part = this.parts[i];
      if (part instanceof InlineDelimiter && part.type == type && part.side & 1)
        return i;
    }
    return null;
  }
  /**
  Remove all inline elements and delimiters starting from the
  given index (which you should get from
  [`findOpeningDelimiter`](#InlineContext.findOpeningDelimiter),
  resolve delimiters inside of them, and return them as an array
  of elements.
  */
  takeContent(startIndex) {
    let content2 = this.resolveMarkers(startIndex);
    this.parts.length = startIndex;
    return content2;
  }
  /**
  Return the delimiter at the given index. Mostly useful to get
  additional info out of a delimiter index returned by
  [`findOpeningDelimiter`](#InlineContext.findOpeningDelimiter).
  Returns null if there is no delimiter at this index.
  */
  getDelimiterAt(index) {
    let part = this.parts[index];
    return part instanceof InlineDelimiter ? part : null;
  }
  /**
  Skip space after the given (document) position, returning either
  the position of the next non-space character or the end of the
  section.
  */
  skipSpace(from) {
    return skipSpace(this.text, from - this.offset) + this.offset;
  }
  elt(type, from, to, children) {
    if (typeof type == "string")
      return elt(this.parser.getNodeType(type), from, to, children);
    return new TreeElement(type, from);
  }
};
InlineContext.linkStart = LinkStart;
InlineContext.imageStart = ImageStart;
InlineContext.emphasisAsterisk = EmphasisAsterisk;
InlineContext.emphasisUnderscore = EmphasisUnderscore;
function injectMarks(elements, marks) {
  if (!marks.length)
    return elements;
  if (!elements.length)
    return marks;
  let elts = elements.slice(), eI = 0;
  for (let mark of marks) {
    while (eI < elts.length && elts[eI].to < mark.to)
      eI++;
    if (eI < elts.length && elts[eI].from < mark.from) {
      let e = elts[eI];
      if (e instanceof Element)
        elts[eI] = new Element(e.type, e.from, e.to, injectMarks(e.children, [mark]));
    } else {
      elts.splice(eI++, 0, mark);
    }
  }
  return elts;
}
var NotLast = [Type.CodeBlock, Type.ListItem, Type.OrderedList, Type.BulletList];
var FragmentCursor = class {
  constructor(fragments, input2) {
    this.fragments = fragments;
    this.input = input2;
    this.i = 0;
    this.fragment = null;
    this.fragmentEnd = -1;
    this.cursor = null;
    if (fragments.length)
      this.fragment = fragments[this.i++];
  }
  nextFragment() {
    this.fragment = this.i < this.fragments.length ? this.fragments[this.i++] : null;
    this.cursor = null;
    this.fragmentEnd = -1;
  }
  moveTo(pos, lineStart) {
    while (this.fragment && this.fragment.to <= pos)
      this.nextFragment();
    if (!this.fragment || this.fragment.from > (pos ? pos - 1 : 0))
      return false;
    if (this.fragmentEnd < 0) {
      let end = this.fragment.to;
      while (end > 0 && this.input.read(end - 1, end) != "\n")
        end--;
      this.fragmentEnd = end ? end - 1 : 0;
    }
    let c = this.cursor;
    if (!c) {
      c = this.cursor = this.fragment.tree.cursor(IterMode.IncludeAnonymous | IterMode.IgnoreMounts);
      c.firstChild();
    }
    let rPos = pos + this.fragment.offset;
    while (c.to <= rPos)
      if (!c.parent())
        return false;
    for (; ; ) {
      if (c.from >= rPos)
        return this.fragment.from <= lineStart;
      if (!c.childAfter(rPos))
        return false;
    }
  }
  matches(hash) {
    let tree = this.cursor.tree;
    while (tree && tree.type.isAnonymous && tree.children[0] instanceof Tree)
      tree = tree.children[0];
    return tree && tree.prop(NodeProp.contextHash) == hash;
  }
  takeNodes(cx) {
    let cur = this.cursor, off = this.fragment.offset, fragEnd = this.fragmentEnd - (this.fragment.openEnd ? 1 : 0);
    let start = cx.absoluteLineStart, end = start, blockI = cx.block.children.length;
    let maxAnonSize = cx.lineStart - cx.block.from >> 2;
    let prevEnd = end, prevI = blockI;
    scan: for (; ; ) {
      if (cur.to - off > Math.min(fragEnd, cx.to) || cur.type.isAnonymous && cur.tree && (cur.to - cur.from > maxAnonSize || !canStopAfterLastChild(cur.tree))) {
        if (cur.type.isAnonymous && cur.firstChild())
          continue;
        break;
      }
      let pos = toRelative(cur.from - off, cx.ranges);
      if (cur.to - off <= cx.ranges[cx.rangeI].to) {
        cx.addNode(cur.tree, pos);
      } else {
        let dummy = new Tree(cx.parser.nodeSet.types[Type.Paragraph], [], [], 0, cx.block.hashProp);
        cx.reusePlaceholders.set(dummy, cur.tree);
        cx.addNode(dummy, pos);
      }
      if (cur.type.isAnonymous || cur.type.is("Block")) {
        if (cur.type.isAnonymous || NotLast.indexOf(cur.type.id) < 0) {
          end = cur.to - off;
          blockI = cx.block.children.length;
        } else {
          end = prevEnd;
          blockI = prevI;
        }
        prevEnd = cur.to - off;
        prevI = cx.block.children.length;
      }
      for (; ; ) {
        if (cur.nextSibling())
          continue scan;
        if (!cur.parent() || !cur.type.isAnonymous)
          break scan;
      }
    }
    while (cx.block.children.length > blockI) {
      cx.block.children.pop();
      cx.block.positions.pop();
    }
    return end - start;
  }
};
function canStopAfterLastChild(tree) {
  while (tree.type.isAnonymous) {
    let last = tree.children[tree.children.length - 1];
    if (last instanceof Tree)
      tree = last;
    else
      return false;
  }
  return tree.type.is("Block") && NotLast.indexOf(tree.type.id) < 0;
}
function toRelative(abs, ranges) {
  let pos = abs;
  for (let i = 1; i < ranges.length; i++) {
    let gapFrom = ranges[i - 1].to, gapTo = ranges[i].from;
    if (gapFrom < abs)
      pos -= gapTo - gapFrom;
  }
  return pos;
}
var markdownHighlighting = styleTags({
  "Blockquote/...": tags.quote,
  HorizontalRule: tags.contentSeparator,
  "ATXHeading1/... SetextHeading1/...": tags.heading1,
  "ATXHeading2/... SetextHeading2/...": tags.heading2,
  "ATXHeading3/...": tags.heading3,
  "ATXHeading4/...": tags.heading4,
  "ATXHeading5/...": tags.heading5,
  "ATXHeading6/...": tags.heading6,
  "Comment CommentBlock": tags.comment,
  Escape: tags.escape,
  Entity: tags.character,
  "Emphasis/...": tags.emphasis,
  "StrongEmphasis/...": tags.strong,
  "Link/... Image/...": tags.link,
  "OrderedList/... BulletList/...": tags.list,
  "BlockQuote/...": tags.quote,
  "InlineCode CodeText": tags.monospace,
  "URL Autolink": tags.url,
  "HeaderMark HardBreak QuoteMark ListMark LinkMark EmphasisMark CodeMark": tags.processingInstruction,
  "CodeInfo LinkLabel": tags.labelName,
  LinkTitle: tags.string,
  Paragraph: tags.content
});
var parser = new MarkdownParser(new NodeSet(nodeTypes).extend(markdownHighlighting), Object.keys(DefaultBlockParsers).map((n) => DefaultBlockParsers[n]), Object.keys(DefaultBlockParsers).map((n) => DefaultLeafBlocks[n]), Object.keys(DefaultBlockParsers), DefaultEndLeaf, DefaultSkipMarkup, Object.keys(DefaultInline).map((n) => DefaultInline[n]), Object.keys(DefaultInline), []);
var StrikethroughDelim = { resolve: "Strikethrough", mark: "StrikethroughMark" };
var Strikethrough = {
  defineNodes: [{
    name: "Strikethrough",
    style: { "Strikethrough/...": tags.strikethrough }
  }, {
    name: "StrikethroughMark",
    style: tags.processingInstruction
  }],
  parseInline: [{
    name: "Strikethrough",
    parse(cx, next, pos) {
      if (next != 126 || cx.char(pos + 1) != 126 || cx.char(pos + 2) == 126)
        return -1;
      let before = cx.slice(pos - 1, pos), after = cx.slice(pos + 2, pos + 3);
      let sBefore = /\s|^$/.test(before), sAfter = /\s|^$/.test(after);
      let pBefore = Punctuation.test(before), pAfter = Punctuation.test(after);
      return cx.addDelimiter(StrikethroughDelim, pos, pos + 2, !sAfter && (!pAfter || sBefore || pBefore), !sBefore && (!pBefore || sAfter || pAfter));
    },
    after: "Emphasis"
  }]
};
function parseRow(cx, line, startI = 0, elts, offset = 0) {
  let count = 0, first = true, cellStart = -1, cellEnd = -1, esc = false;
  let parseCell = () => {
    elts.push(cx.elt("TableCell", offset + cellStart, offset + cellEnd, cx.parser.parseInline(line.slice(cellStart, cellEnd), offset + cellStart)));
  };
  for (let i = startI; i < line.length; i++) {
    let next = line.charCodeAt(i);
    if (next == 124 && !esc) {
      if (!first || cellStart > -1)
        count++;
      first = false;
      if (elts) {
        if (cellStart > -1)
          parseCell();
        elts.push(cx.elt("TableDelimiter", i + offset, i + offset + 1));
      }
      cellStart = cellEnd = -1;
    } else if (esc || next != 32 && next != 9) {
      if (cellStart < 0)
        cellStart = i;
      cellEnd = i + 1;
    }
    esc = !esc && next == 92;
  }
  if (cellStart > -1) {
    count++;
    if (elts)
      parseCell();
  }
  return count;
}
function hasPipe(str, start) {
  for (let i = start; i < str.length; i++) {
    let next = str.charCodeAt(i);
    if (next == 124)
      return true;
    if (next == 92)
      i++;
  }
  return false;
}
var delimiterLine = /^[>\s]*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?\s*)?$/;
var TableParser = class {
  constructor() {
    this.rows = null;
  }
  nextLine(cx, line, leaf) {
    if (this.rows == null) {
      this.rows = false;
      let lineText;
      if ((line.next == 45 || line.next == 58 || line.next == 124) && delimiterLine.test(lineText = line.text.slice(line.pos))) {
        let firstRow = [], firstCount = parseRow(cx, leaf.content, 0, firstRow, leaf.start);
        if (firstCount == parseRow(cx, lineText, 0))
          this.rows = [
            cx.elt("TableHeader", leaf.start, leaf.start + leaf.content.length, firstRow),
            cx.elt("TableDelimiter", cx.lineStart + line.pos, cx.lineStart + line.text.length)
          ];
      }
    } else if (this.rows) {
      let content2 = [];
      parseRow(cx, line.text, line.pos, content2, cx.lineStart);
      this.rows.push(cx.elt("TableRow", cx.lineStart + line.pos, cx.lineStart + line.text.length, content2));
    }
    return false;
  }
  finish(cx, leaf) {
    if (!this.rows)
      return false;
    cx.addLeafElement(leaf, cx.elt("Table", leaf.start, leaf.start + leaf.content.length, this.rows));
    return true;
  }
};
var Table = {
  defineNodes: [
    { name: "Table", block: true },
    { name: "TableHeader", style: { "TableHeader/...": tags.heading } },
    "TableRow",
    { name: "TableCell", style: tags.content },
    { name: "TableDelimiter", style: tags.processingInstruction }
  ],
  parseBlock: [{
    name: "Table",
    leaf(_, leaf) {
      return hasPipe(leaf.content, 0) ? new TableParser() : null;
    },
    endLeaf(cx, line, leaf) {
      if (leaf.parsers.some((p) => p instanceof TableParser) || !hasPipe(line.text, line.basePos))
        return false;
      let next = cx.peekLine();
      return delimiterLine.test(next) && parseRow(cx, line.text, line.basePos) == parseRow(cx, next, line.basePos);
    },
    before: "SetextHeading"
  }]
};
var TaskParser = class {
  nextLine() {
    return false;
  }
  finish(cx, leaf) {
    cx.addLeafElement(leaf, cx.elt("Task", leaf.start, leaf.start + leaf.content.length, [
      cx.elt("TaskMarker", leaf.start, leaf.start + 3),
      ...cx.parser.parseInline(leaf.content.slice(3), leaf.start + 3)
    ]));
    return true;
  }
};
var TaskList = {
  defineNodes: [
    { name: "Task", block: true, style: tags.list },
    { name: "TaskMarker", style: tags.atom }
  ],
  parseBlock: [{
    name: "TaskList",
    leaf(cx, leaf) {
      return /^\[[ xX]\][ \t]/.test(leaf.content) && cx.parentType().name == "ListItem" ? new TaskParser() : null;
    },
    after: "SetextHeading"
  }]
};
function parseSubSuper(ch, node, mark) {
  return (cx, next, pos) => {
    if (next != ch || cx.char(pos + 1) == ch)
      return -1;
    let elts = [cx.elt(mark, pos, pos + 1)];
    for (let i = pos + 1; i < cx.end; i++) {
      let next2 = cx.char(i);
      if (next2 == ch)
        return cx.addElement(cx.elt(node, pos, i + 1, elts.concat(cx.elt(mark, i, i + 1))));
      if (next2 == 92)
        elts.push(cx.elt("Escape", i, i++ + 2));
      if (space(next2))
        break;
    }
    return -1;
  };
}
var Superscript = {
  defineNodes: [
    { name: "Superscript", style: tags.special(tags.content) },
    { name: "SuperscriptMark", style: tags.processingInstruction }
  ],
  parseInline: [{
    name: "Superscript",
    parse: parseSubSuper(94, "Superscript", "SuperscriptMark")
  }]
};
var Subscript = {
  defineNodes: [
    { name: "Subscript", style: tags.special(tags.content) },
    { name: "SubscriptMark", style: tags.processingInstruction }
  ],
  parseInline: [{
    name: "Subscript",
    parse: parseSubSuper(126, "Subscript", "SubscriptMark")
  }]
};
var Emoji = {
  defineNodes: [{ name: "Emoji", style: tags.character }],
  parseInline: [{
    name: "Emoji",
    parse(cx, next, pos) {
      let match;
      if (next != 58 || !(match = /^[a-zA-Z_0-9]+:/.exec(cx.slice(pos + 1, cx.end))))
        return -1;
      return cx.addElement(cx.elt("Emoji", pos, pos + 1 + match[0].length));
    }
  }]
};

// src/structure.mjs
function headingKey(label2) {
  return label2.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function frontmatterLength(source) {
  return /^\uFEFF?(?:[ \t]*\r?\n)*---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(source)?.[0].length || 0;
}
function outlineReader() {
  let last;
  return (source, org = false) => {
    if (org === last?.org && source === last.source) return last.outline;
    let fragments = [];
    if (!org && last?.tree && source.length > 4096) {
      const old = last.source;
      let from = 0, toA = old.length, toB = source.length;
      const step = 2048;
      while (from + step <= Math.min(toA, toB) && old.slice(from, from + step) === source.slice(from, from + step)) from += step;
      while (from < toA && from < toB && old.charCodeAt(from) === source.charCodeAt(from)) from++;
      while (Math.min(toA, toB) >= from + step && old.slice(toA - step, toA) === source.slice(toB - step, toB)) {
        toA -= step;
        toB -= step;
      }
      while (toA > from && toB > from && old.charCodeAt(toA - 1) === source.charCodeAt(toB - 1)) {
        toA--;
        toB--;
      }
      fragments = TreeFragment.applyChanges(TreeFragment.addTree(last.tree), [{ fromA: from, fromB: from, toA, toB }]);
    }
    const tree = org ? null : parser.parse(source, fragments);
    const outline = parseStructure(source, org, tree);
    last = { source, org, tree, outline };
    return outline;
  };
}
var structure = typeof document === "undefined" ? parseStructure : outlineReader();
function parseStructure(source, org = false, tree = org ? null : parser.parse(source)) {
  const headings = [], literals = [], markers = [], blocks = [], breaks = [], exportEnds = [];
  const counts = /* @__PURE__ */ new Map();
  const add = (from, to, level, label2, topLevel = true) => {
    const key2 = headingKey(label2), identity = `${level}:${key2}`;
    const occurrence = counts.get(identity) || 0;
    counts.set(identity, occurrence + 1);
    headings.push({ from, to, level, label: label2, key: key2, occurrence, topLevel });
    markers.push({ from, role: ["Section", "Slide", "Claim", "Region"][level - 1] || "Heading" });
  };
  if (org) {
    let offset2 = 0;
    const stack2 = [], opaqueNames = /* @__PURE__ */ new Set(["src", "example", "export", "comment", "agent-comment"]);
    for (const line of source.split("\n")) {
      const begin = /^\s*#\+begin_([\w-]+)\b/i.exec(line);
      const end = /^\s*#\+end_([\w-]+)\s*$/i.exec(line);
      const active = stack2.at(-1);
      if (end && active?.role === end[1].toLowerCase()) {
        const block = stack2.pop();
        blocks.push({ ...block, endFrom: offset2, to: offset2 + line.length });
        if (block.opaque) literals.push({ from: block.from, to: offset2 + line.length });
        markers.push({ from: offset2, role: block.role, closing: true });
      } else if (!active?.opaque && begin) {
        const role = begin[1].toLowerCase();
        stack2.push({ from: offset2, startEnd: offset2 + line.length, role, opaque: opaqueNames.has(role) });
        markers.push({ from: offset2, role });
      } else if (!active?.opaque) {
        const match = /^(\*+)[ \t]+(.+?)\r?$/.exec(line);
        if (match) add(
          offset2,
          offset2 + line.length,
          match[1].length,
          match[2].replace(/\[\[[^\]]+\]\[([^\]]+)\]\]/g, "$1"),
          !stack2.length
        );
        if (!stack2.length && /^\s*-{5,}\s*$/.test(line)) breaks.push({ from: offset2, to: offset2 + line.length });
      }
      offset2 += line.length + 1;
    }
    for (const block of stack2) if (block.opaque) literals.push({ from: block.from, to: source.length });
    return { headings, markers, blocks, breaks, unfinished: stack2.map((b) => ({ ...b, to: source.length })), literals: literals.sort((a, b) => a.from - b.from) };
  }
  const frontmatter = frontmatterLength(source);
  if (frontmatter) literals.push({ from: 0, to: frontmatter });
  tree.iterate({ enter(node) {
    if (node.name !== "Document" && node.from < frontmatter) return false;
    if (["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock"].includes(node.name)) {
      if (node.name === "CommentBlock" && node.node.parent?.name === "Document" && source.slice(node.from, node.to).trim() === "<!-- matsugit:export-end -->")
        exportEnds.push({ from: node.from, to: node.to });
      literals.push({ from: node.from, to: node.to });
      return false;
    }
    if (node.name === "HorizontalRule" && node.from >= frontmatter && node.node.parent?.name === "Document")
      breaks.push({ from: node.from, to: node.to });
    const match = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
    if (!match || node.from < frontmatter) return;
    const omit = [];
    node.node.toTree().iterate({ enter(child) {
      if (["HeaderMark", "EmphasisMark", "LinkMark", "URL", "LinkTitle", "CodeMark", "HTMLTag"].includes(child.name)) {
        omit.push([node.from + child.from, node.from + child.to]);
        return false;
      }
    } });
    let label2 = "", cursor = node.from;
    for (const [from, to] of omit) {
      label2 += source.slice(cursor, from);
      cursor = to;
    }
    label2 += source.slice(cursor, node.to);
    label2 = label2.replace(/\s+\{[^{}]*\}\s*$/, "").trim();
    if (typeof document !== "undefined" && /[&<]/.test(label2)) {
      const decoder = document.createElement("textarea");
      decoder.innerHTML = label2;
      label2 = decoder.value;
    }
    add(node.from, node.to, Number(match[1]), label2, node.node.parent?.name === "Document");
    return false;
  } });
  let offset = 0, literal2 = 0;
  const stack = [];
  for (const line of source.split("\n")) {
    while (literal2 < literals.length && literals[literal2].to < offset) literal2++;
    const ignored = offset < frontmatter || literals[literal2] && offset >= literals[literal2].from && offset < literals[literal2].to;
    const fence = !ignored && /^ {0,3}(:{3,})\s*(.*?)\s*$/.exec(line);
    if (fence) {
      if (fence[2]) {
        const role = /(?:^|[.{\s])([a-z][a-z-]*)\b/.exec(fence[2])?.[1] || "block";
        stack.push({ from: offset, startEnd: offset + line.length, width: fence[1].length, role });
        markers.push({ from: offset, role });
      } else if (stack.length) {
        const block = stack.pop();
        blocks.push({ ...block, endFrom: offset, to: offset + line.length });
        markers.push({ from: offset, role: block.role, closing: true });
      }
    }
    offset += line.length + 1;
  }
  for (const match of source.matchAll(/^ {0,3}>[ \t]*\[!TAKEAWAY\][ \t]*\r?$/gm)) {
    if (literals.some((range) => match.index >= range.from && match.index < range.to)) continue;
    let end = match.index + match[0].length;
    for (const line of source.slice(end + 1).split("\n")) {
      if (!/^ {0,3}>/.test(line)) break;
      end += line.length + 1;
    }
    blocks.push({ from: match.index, startEnd: match.index + match[0].length, to: end, role: "takeaway", syntax: "callout" });
    markers.push({ from: match.index, role: "takeaway" });
  }
  const comments = blocks.filter((b) => b.role === "agent-comment");
  const visible = comments.length ? headings.filter((h) => !comments.some((b) => h.from > b.from && h.from < b.to)) : headings;
  counts.clear();
  for (const heading2 of visible) {
    const identity = `${heading2.level}:${heading2.key}`;
    heading2.occurrence = counts.get(identity) || 0;
    counts.set(identity, heading2.occurrence + 1);
  }
  return {
    headings: visible,
    markers: markers.sort((a, b) => a.from - b.from),
    blocks,
    breaks,
    literals,
    exportEnd: exportEnds.find((item) => ![...blocks, ...stack.map((b) => ({ ...b, to: source.length }))].some((block) => item.from > block.from && item.from < block.to)),
    unfinished: stack.map((b) => ({ ...b, to: source.length }))
  };
}

// src/content-review.mjs
var scalar = /^([+-]?\d{1,12}(?:\.\d{1,6})?)(%| days?| hours?| minutes?| ms| seconds?| km| users?)$/i;
var field = (s) => s.trim().replace(/^\*\*(.*)\*\*$/, "$1");
var key = (s) => s.toLowerCase().trim().replace(/\s+/g, " ");
var cells = (row) => row.trim().slice(1, -1).split("|").map(field);
var period = /^(?:20\d\d(?: Q[1-4])?|Q[1-4] 20\d\d)$/;
var label = /^[\p{L}][\p{L}\p{N} -]{0,60}$/u;
var requirement = /^(?:[A-Z][A-Z0-9_]{1,24}-\d{1,12})$/;
var statuses = /* @__PURE__ */ new Set([
  "draft",
  "in review",
  "approved",
  "accepted",
  "rejected",
  "implemented",
  "verified",
  "deprecated",
  "blocked",
  "pending",
  "open",
  "closed",
  "supported",
  "not supported"
]);
var reference = (value) => value.replace(/^\[([A-Z\d_-]+)\]\([^)]+\)$/, "$1");
function freshness(tables, issues) {
  const groups = /* @__PURE__ */ new Map();
  for (const { fields, rows, chart, line } of tables) {
    if (rows.length < 2 || !["year", "period", "date"].includes(key(fields[0]))) continue;
    const id = JSON.stringify(fields.map(key));
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ rows, chart, line });
  }
  for (const pair of groups.values()) {
    if (pair.length !== 2 || issues.length >= 20) continue;
    const chart = pair.find((t2) => t2.chart), data = pair.find((t2) => !t2.chart);
    if (!chart || !data || chart.rows.length >= data.rows.length) continue;
    const dates = data.rows.map((r) => r.cells[0]);
    const scale = [/^20\d\d$/, /^20\d\d Q[1-4]$/, /^20\d\d-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?$/].find((re) => dates.every((d) => re.test(d) && d.length === dates[0].length));
    if (!scale || dates.some((d, i) => i && dates[i - 1] >= d)) continue;
    const matches = chart.rows.every((row, i) => row.cells.every((v, j) => {
      const other = data.rows[i].cells[j];
      if (!j) return v === other;
      return /^-?\d+(?:\.\d+)?$/.test(v) && (v === other || v + chart.chart.attrs.unit === other);
    }));
    if (!matches) continue;
    issues.push({
      line: chart.line,
      other: data.rows.at(-1).line,
      message: "The chart ends in " + chart.rows.at(-1).cells[0] + ". The matching table continues to " + dates.at(-1) + "."
    });
  }
}
function evidenceReview(lines, charts = []) {
  const records = /* @__PURE__ */ new Map(), issues = [], claims = [], tables = [], requirements = /* @__PURE__ */ new Map();
  const remember = (name2, when, value, line) => {
    if (!label.test(name2) || when && !period.test(when) || !scalar.test(value)) return;
    const id = key(name2) + "|" + key(when);
    records.set(id, records.has(id) ? null : { line, value });
  };
  let header, start = -2;
  for (const line of lines) {
    const s = line.text.trim();
    if (s.startsWith("|") && s.endsWith("|") && s.length < 4096 && !s.includes("\\|")) {
      if (line.index !== start + 1) header = null;
      start = line.index;
      const row = cells(s);
      if (!header) {
        header = { fields: row, separator: false, line, rows: [] };
        continue;
      }
      const fields = header.fields;
      if (fields.length !== row.length || fields.length > 12) {
        header = null;
        continue;
      }
      if (!header.separator) {
        if (row.every((token) => /^:?-{3,}:?$/.test(token))) {
          header.separator = true;
          if (charts.length && ["year", "period", "date"].includes(key(fields[0]))) {
            header.chart = charts.find((b) => line.from >= b.from && line.from <= b.to);
            tables.push(header);
          }
        } else header = null;
        continue;
      }
      const names = fields.map(key), column = (k) => row[names.indexOf(k)];
      if (new Set(names).size !== names.length) continue;
      if (header.rows.length < 500) header.rows.push({ cells: row, line });
      if (names.includes("status") && names.filter((n) => ["id", "requirement", "requirement id"].includes(n)).length === 1) {
        const id = reference(column("requirement id") ?? column("requirement") ?? column("id"));
        const value = column("status");
        if (requirement.test(id)) requirements.set(
          id,
          requirements.has(id) || !statuses.has(key(value)) ? null : { value, line }
        );
      }
      if (names.includes("metric") && names.includes("actual") && names.every((n) => ["metric", "period", "year", "actual", "target"].includes(n))) {
        if (names.includes("period") && names.includes("year")) continue;
        const when = column("period") ?? column("year") ?? "";
        if (!when && (names.includes("period") || names.includes("year"))) continue;
        remember(column("metric"), when, column("actual"), line);
      } else if (["period", "year"].includes(names[0]) && period.test(row[0])) {
        for (let i = 1; i < row.length; i++) remember(fields[i], row[0], row[i], line);
      }
      continue;
    }
    if (s.length > 200 || !/\d/.test(s)) continue;
    const clean = s.replace(/^#{1,6}\s+|^[-*+] /, "").replaceAll("**", "").replace(/\s+\{[^{}]+\}$/, "");
    const status = /^(?:Requirement )?(\[?[A-Z][A-Z0-9_]{1,24}-\d{1,12}\]?(?:\([^)]+\))?) (?:is|has status) ([a-zA-Z ]+)[.!]?$/.exec(clean);
    if (status && statuses.has(key(status[2]))) claims.push({ id: reference(status[1]), value: status[2], line });
    const match = /^([\p{L}][\p{L}\p{N} -]{0,60}?) (?:is|reached|fell to|rose to|stands at|was) ([+-]?\d+(?:\.\d+)?(?:%| [a-z]+))(?: in ([Q0-9 ]+))?[.!]?$/iu.exec(clean);
    if (match && scalar.test(match[2])) claims.push({ line, name: match[1], value: match[2], when: match[3] || "" });
  }
  for (const claim of claims) {
    if (issues.length >= 20) break;
    if (claim.id) {
      const entry = requirements.get(claim.id);
      if (entry && key(entry.value) !== key(claim.value)) issues.push({
        line: claim.line,
        other: entry.line,
        message: claim.id + " is " + claim.value + " here and " + entry.value + " in the status table on line " + (entry.line.index + 1) + "."
      });
      continue;
    }
    const record = records.get(key(claim.name) + "|" + key(claim.when));
    if (!record) continue;
    const [, a, u] = scalar.exec(record.value), [, b, v] = scalar.exec(claim.value);
    if (u.toLowerCase() !== v.toLowerCase() || Number(a) === Number(b)) continue;
    issues.push({
      line: claim.line,
      other: record.line,
      message: claim.name + (claim.when ? " in " + claim.when : "") + " is " + claim.value + " here and " + record.value + " in the table on line " + (record.line.index + 1) + "."
    });
    if (issues.length === 20) break;
  }
  freshness(tables, issues);
  return issues;
}

// src/check.mjs
var LIMITS = {
  columns: [2, 3],
  rows: [2, 3],
  metrics: [1, 4],
  comparison: [2, 3],
  timeline: [2, 6],
  decision: [2, 4],
  implication: [2, 2]
};
var ITEM = { columns: "column", rows: "row", implication: "column" };
var CHART_TYPES = ["bar", "barh", "line", "scatter", "stacked", "stacked100"];
var KNOWN = [
  "takeaway",
  "source",
  "notes",
  "columns",
  "column",
  "rows",
  "row",
  "metrics",
  "comparison",
  "timeline",
  "decision",
  "assertion",
  "claim",
  "chart",
  "implication",
  "mapping",
  "annotated",
  "evidence",
  "callout",
  "canvas",
  "agent-comment",
  "compact",
  "data-table",
  "quotation",
  "attribution",
  "collapsible",
  "content-table"
];
var FOREIGN = /* @__PURE__ */ new Set([
  "incremental",
  "nonincremental",
  "fragment",
  "aside",
  "footer",
  "center",
  "smaller",
  "scrollable",
  "absolute",
  "panel-tabset",
  "content-visible",
  "content-hidden",
  "sources",
  "comment",
  "block",
  "note",
  "tip",
  "warning",
  "important",
  "caution"
]);
var BOOLEANS = [
  "slide-section-dividers",
  "slide-empty-slides",
  "slide-title-page",
  "publish-sources",
  "include-notes",
  "document-collapsible"
];
var FENCE = /^ {0,3}(:{3,})[ \t]*(.*?)[ \t]*$/;
var title = (role) => role[0].toUpperCase() + role.slice(1).replaceAll("-", " ");
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}
function orgCheck(source) {
  const parsed = structure(source, true), findings = [];
  const line = (from) => source.slice(0, from).split("\n").length;
  for (const block of parsed.unfinished.slice(0, 1)) findings.push({
    code: "block-open",
    severity: "problem",
    slide: null,
    title: "",
    from: block.from,
    line: line(block.from),
    message: `The ${title(block.role)} block that starts on line ${line(block.from)} is never closed.`,
    how: `Add a line with \`#+end_${block.role}\` where the block should end.`
  });
  return findings;
}
function evidenceMismatch(lines, heading2) {
  const rows = lines.filter((line) => /^\s*\|/.test(line.text));
  if (rows.length !== 3 || rows[2].index !== rows[0].index + 2 || !/^\s*\|(?:\s*:?-{3,}:?\s*\|){3}\s*$/.test(rows[1].text)) return;
  const cells2 = (line) => line.text.trim().slice(1, -1).split("|").map((s) => s.trim().replace(/^\*\*(.*)\*\*$/, "$1"));
  if (!rows.every((row) => row.text.trim().endsWith("|"))) return;
  const fields = cells2(rows[0]).map((s) => s.toLowerCase());
  const values = cells2(rows[2]);
  if (fields.length !== 3 || values.length !== 3 || !["metric", "actual", "target"].every((k) => fields.includes(k))) return;
  const [label2, actual, target] = ["metric", "actual", "target"].map((k) => values[fields.indexOf(k)]);
  if (!/^[\p{L}][\p{L}\p{N} -]{0,60}$/u.test(label2) || ![actual, target].every((v) => /^\d+(?:\.\d+)?%$/.test(v))) return;
  const actualNumber = parseFloat(actual), targetNumber = parseFloat(target);
  const metric = label2.toLowerCase();
  for (const line of [heading2, ...lines]) {
    const statement = line.text.replace(/^#{2,3}\s+/, "").replaceAll("**", "").trim();
    const match = /^([\p{L}][\p{L}\p{N} -]{0,60}?)\s+(?:reached|was|is|stands at|rose to|fell to)\s+(\d+(?:\.\d+)?%)(?:[.!]|\s+\{[^}]+\})?$/iu.exec(statement);
    if (match && match[1].toLowerCase() === metric && parseFloat(match[2]) !== actualNumber)
      return { line, text: label2 + " is " + match[2] + " here, but the table lists " + actual + " as actual and " + target + " as target." };
    const comparison = /^([\p{L}][\p{L}\p{N} -]{0,60}?) (?:is |was |came in )?(above|below|cleared|exceeded) (?:the )?(\d+(?:\.\d+)?%) target[.!]?$/u.exec(statement.toLowerCase());
    if (!comparison || ![metric, "we", "the pilot"].includes(comparison[1]) || parseFloat(comparison[3]) !== targetNumber) continue;
    if (comparison[2] === "cleared" && !["accuracy", "coverage", "uptime", "completion rate"].includes(metric)) continue;
    if (comparison[2] === "below" ? actualNumber >= targetNumber : actualNumber <= targetNumber)
      return { line, text: "Check the conclusion against the table: " + label2 + " is " + actual + " with a target of " + target + "." };
  }
}
function checkDeck(source, org = false, measured = []) {
  if (org) return orgCheck(source);
  const parsed = structure(source, false);
  const lines = [];
  let offset = 0;
  for (const raw of source.split("\n")) {
    lines.push({ from: offset, to: offset + raw.length, text: raw.replace(/\r$/, ""), index: lines.length });
    offset += raw.length + 1;
  }
  let pointer = 0;
  for (const line of lines) {
    while (pointer < parsed.literals.length && parsed.literals[pointer].to <= line.from) pointer++;
    const literal2 = parsed.literals[pointer];
    line.literal = !!literal2 && line.from >= literal2.from && line.from < literal2.to;
  }
  const blank = (line) => !line.text.trim();
  const glued = (index) => {
    const previous = lines[index - 1];
    return !!previous && !blank(previous) && !previous.literal && !FENCE.test(previous.text) && !/^ {0,3}#{1,6}(\s|$)/.test(previous.text) && !/^\s*\|/.test(previous.text) && !/^ {0,3}([-*_])( *\1){2,} *$/.test(previous.text);
  };
  const blocks = [], stack = [], strays = [];
  for (const line of lines) {
    if (line.literal) continue;
    const fence = FENCE.exec(line.text);
    if (!fence) continue;
    const label2 = fence[2].replace(/[ \t]*:{3,}$/, "");
    if (label2) {
      const role = /(?:^|[.{\s])([a-z][a-z-]*)\b/.exec(label2)?.[1] || "block";
      const attrs = Object.fromEntries([...label2.matchAll(/([\w-]+)=(?:"([^"]*)"|'([^']*)'|(\S+?))(?=[\s}]|$)/g)].map((match) => [match[1], match[2] ?? match[3] ?? match[4]]));
      const block = {
        role,
        label: label2,
        attrs,
        width: fence[1].length,
        from: line.from,
        open: line.index,
        close: null,
        to: source.length,
        parent: stack.at(-1) || null,
        glued: glued(line.index)
      };
      block.opaque = role === "agent-comment" || !!block.parent?.opaque;
      blocks.push(block);
      stack.push(block);
    } else if (stack.length) {
      const block = stack.pop();
      block.close = line.index;
      block.to = line.to;
    } else strays.push(line);
  }
  const enclosing = (from) => blocks.findLast((block) => from > block.from && from < block.to) || null;
  const settings = {};
  const settingsEnd = frontmatterLength(source);
  for (const line of lines) {
    if (line.from >= settingsEnd) break;
    const match = /^([A-Za-z][\w-]*):[ \t]*(.*?)[ \t]*$/.exec(line.text);
    if (match) settings[match[1]] = { line, raw: match[2], value: match[2].replace(/\s+#.*$/, "").replace(/^(['"])(.*)\1$/, "$2") };
  }
  const layout = settings["slide-layout"]?.value || "";
  const structured = layout === "structured", arranged = structured || layout === "title-claim";
  const blockStarts = new Set(blocks.map((block) => block.from));
  let number2 = 0;
  const tops = parsed.headings.filter((heading2) => heading2.topLevel && heading2.level <= 2 && !blockStarts.has(heading2.from) && !enclosing(heading2.from)?.opaque).map((h) => h.level === 2 ? { ...h, number: ++number2 } : h);
  const where = (from) => {
    const heading2 = tops.findLast((item) => item.from <= from);
    return heading2?.level === 2 ? { slide: heading2.number, title: heading2.label } : { slide: null, title: heading2 ? heading2.label : "" };
  };
  const findings = [];
  const add = (code, severity, from, message, how, fix, scope = "both") => findings.push({
    code,
    severity,
    scope,
    ...where(from),
    from,
    line: source.slice(0, from).split("\n").length,
    message,
    how,
    ...fix ? { fix } : {}
  });
  const lineOf = (from) => lines.findLast((line) => line.from <= from);
  const fenceText = (block) => ":".repeat(block.width);
  const first = lines.find((line) => !blank(line));
  if (!settingsEnd && first && /^﻿?---[ \t]*$/.test(first.text) && /^[A-Za-z][\w-]*:/.test(lines[first.index + 1]?.text || ""))
    add(
      "settings-open",
      "problem",
      first.from,
      "The settings block at the top starts with `---` but never ends, so the settings are read as slide text.",
      "Add a line with just `---` after the last setting."
    );
  for (const key2 of BOOLEANS) {
    const setting = settings[key2];
    if (setting && /^['"]/.test(setting.raw)) add(
      "setting-quoted",
      "problem",
      setting.line.from,
      `The setting \`${key2}\` must be true or false without quotation marks.`,
      `Write \`${key2}: ${setting.value}\`.`,
      /^(true|false)$/.test(setting.value) ? { label: "Remove quotes", changes: [{ from: setting.line.from, to: setting.line.to, insert: `${key2}: ${setting.value}` }] } : void 0,
      key2.startsWith("slide-") ? "slides" : "both"
    );
  }
  if (settings["slide-layout"] && !["default", "structured", "title-claim"].includes(layout))
    add(
      "setting-layout",
      "problem",
      settings["slide-layout"].line.from,
      `\`slide-layout: ${layout}\` is not a layout matsugit knows.`,
      "Use `slide-layout: structured`.",
      { label: "Use structured", changes: [{ from: settings["slide-layout"].line.from, to: settings["slide-layout"].line.to, insert: "slide-layout: structured" }] }
    );
  if (settings["slide-aspect-ratio"] && !["16:9", "4:3"].includes(settings["slide-aspect-ratio"].value))
    add("setting-ratio", "problem", settings["slide-aspect-ratio"].line.from, 'The slide shape must be "16:9" or "4:3".', 'Write `slide-aspect-ratio: "16:9"`.');
  for (const line of strays) add(
    "block-stray",
    "problem",
    line.from,
    "This `" + line.text.trim() + "` line does not close anything, so the colons will show up as text.",
    "Remove the line, or add the opening line it belongs to.",
    { label: "Remove line", changes: [{ from: line.from, to: Math.min(source.length, line.to + 1), insert: "" }] }
  );
  for (const block of blocks) {
    if (block.opaque) continue;
    if (block.glued) add(
      "block-glued",
      "problem",
      block.from,
      `\`${lines[block.open].text.trim()}\` needs an empty line above it. Right now it is read as ordinary text, so the colons show up on the slide.`,
      "Add an empty line before it.",
      { label: "Add empty line", changes: [{ from: block.from, to: block.from, insert: "\n" }] }
    );
    if (!KNOWN.includes(block.role) && !FOREIGN.has(block.role) && !block.role.startsWith("callout-")) {
      const guess = KNOWN.map((name2) => [distance(block.role, name2), name2]).sort((a, b) => a[0] - b[0])[0];
      if (guess[0] <= (block.role.length <= 5 ? 1 : 2)) {
        const at = block.from + lines[block.open].text.indexOf(block.role);
        add(
          "block-name",
          "tip",
          block.from,
          `\`${block.role}\` is not a block matsugit knows. Did you mean \`${guess[1]}\`?`,
          `Change it to \`${guess[1]}\` if that is what you meant.`,
          { label: `Change to ${guess[1]}`, changes: [{ from: at, to: at + block.role.length, insert: guess[1] }] }
        );
      }
    }
  }
  const open = blocks.find((block) => block.close === null && !block.glued && !block.opaque);
  if (open) {
    const next = tops.find((heading2) => heading2.from > open.from);
    const at = next ? next.from : source.length;
    const swallowed = next?.level === 2 ? `, including slide ${next.number} ("${next.label}")` : "";
    add(
      "block-open",
      "problem",
      open.from,
      `The ${title(open.role)} block that starts on line ${open.open + 1} is never closed, so everything after it${swallowed} is treated as part of it.`,
      `Add a line with just \`${fenceText(open)}\` where the block should end.`,
      { label: "Close the block", changes: [{ from: at, to: at, insert: next ? fenceText(open) + "\n\n" : (source.endsWith("\n") || !source ? "" : "\n") + fenceText(open) + "\n" }] }
    );
  }
  for (const line of lines) {
    if (line.literal || enclosing(line.from)?.opaque) continue;
    if (/^ {0,3}>[ \t]*\[!TAKEAWAY\]/.test(line.text) && glued(line.index) && !/^ {0,3}>/.test(lines[line.index - 1].text))
      add(
        "block-glued",
        "problem",
        line.from,
        "This takeaway needs an empty line above it. Right now it is read as ordinary text.",
        "Add an empty line before it.",
        { label: "Add empty line", changes: [{ from: line.from, to: line.from, insert: "\n" }] }
      );
    const heading2 = /^( {0,3}#{2,4})([^\s#].*)$/.exec(line.text);
    if (heading2) add(
      "heading-space",
      "problem",
      line.from,
      `\`${heading2[1].trim()}\` needs a space after it to become a heading.`,
      `Write \`${heading2[1].trim()} ${heading2[2].slice(0, 30)}\`.`,
      { label: "Add space", changes: [{ from: line.from + heading2[1].length, to: line.from + heading2[1].length, insert: " " }] }
    );
    const previous = lines[line.index - 1];
    if (/^ {0,3}-{3,}[ \t]*$/.test(line.text) && previous && !blank(previous) && !previous.literal && !/^ {0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||:{3,})/.test(previous.text))
      add(
        "break-glued",
        "problem",
        line.from,
        "This `---` sits directly under a line of text, so that line becomes a heading instead of the slide continuing on a new page.",
        "Add an empty line before `---`.",
        { label: "Add empty line", changes: [{ from: line.from, to: line.from, insert: "\n" }] }
      );
  }
  const usable = (block) => block.close !== null && !block.glued && !block.opaque;
  let needsLayout = null;
  for (const block of blocks) {
    if (!usable(block) || !LIMITS[block.role]) continue;
    const items = [];
    for (let index = block.open + 1; index < block.close; index++) {
      const line = lines[index], inner = blocks.find((child) => child.parent === block && child.open === index);
      if (inner) {
        items.push({ kind: inner.role === ITEM[block.role] ? "item" : "other", from: line.from });
        index = inner.close ?? block.close;
      } else if (!blank(line)) items.push({ kind: !line.literal && /^ {0,3}####(\s|$)/.test(line.text) ? "h4" : "other", from: line.from });
    }
    const explicit = items.length > 0 && items.every((item) => item.kind === "item");
    if ((block.role === "rows" || block.role === "columns" && !explicit) && !arranged) needsLayout ||= block;
    if (["columns", "rows"].includes(block.role) && !arranged) continue;
    const name2 = title(block.role), [low, high] = LIMITS[block.role];
    const scope = ["columns", "rows"].includes(block.role) ? "slides" : "both";
    const range = low === high ? `exactly ${low}` : high - low === 1 ? `${low} or ${high}` : `${low} to ${high}`;
    let parts;
    if (explicit) parts = items.length;
    else if (items.some((item) => item.kind === "item") && items.some((item) => item.kind === "h4")) {
      add(
        "parts-mixed",
        "problem",
        block.from,
        `This ${name2} block mixes \`####\` headings with separate \`${ITEM[block.role]}\` blocks.`,
        `Use one style: either a \`####\` heading to start each part, or one \`${ITEM[block.role]}\` block per part.`,
        void 0,
        scope
      );
      continue;
    } else if (items.length && items[0].kind !== "h4") {
      add(
        "parts-start",
        "problem",
        items[0].from,
        `Each part of a ${name2} block must start with a \`####\` heading. This content comes before the first one.`,
        "Add a line such as `#### First part` above it, or move the content into a part.",
        { label: "Add heading", changes: [{ from: items[0].from, to: items[0].from, insert: "#### Part title\n\n" }] },
        scope
      );
      continue;
    } else {
      const heads = items.filter((item) => item.kind === "h4");
      parts = heads.length;
      for (const head of heads) {
        const following = items[items.indexOf(head) + 1];
        if (!following || following.kind === "h4") add(
          "parts-empty",
          "problem",
          head.from,
          `This part of the ${name2} block has a heading but no content.`,
          "Write something under the heading, or remove the heading.",
          void 0,
          scope
        );
      }
    }
    if (parts < low || parts > high) add(
      "parts-count",
      "problem",
      block.from,
      `This ${name2} block has ${parts} ${parts === 1 ? "part" : "parts"}. ${name2} works with ${range}.`,
      parts > high ? "Merge parts, or move some to a second slide with a `---` line." : `Add ${parts ? "another" : "a"} part: a \`####\` heading with content under it.`,
      void 0,
      scope
    );
  }
  if (needsLayout) {
    const key2 = settings["slide-layout"];
    const settingsClose = lines.findLast((line) => line.from < settingsEnd && /^(---|\.\.\.)[ \t]*$/.test(line.text));
    add(
      "layout-off",
      "problem",
      needsLayout.from,
      `This deck uses ${title(needsLayout.role)}, but the slide layout is not switched on, so the parts will not be arranged.`,
      "Add `slide-layout: structured` to the settings at the top of the file.",
      key2 ? void 0 : { label: "Switch on layout", changes: [settingsEnd ? { from: settingsClose.from, to: settingsClose.from, insert: "slide-layout: structured\n" } : { from: 0, to: 0, insert: "---\nslide-layout: structured\n---\n\n" }] }
    );
  }
  for (const block of blocks) {
    if (!usable(block) || block.role !== "chart") continue;
    const body = lines.slice(block.open + 1, block.close);
    if (!body.some((line) => /^\s*\|/.test(line.text))) add(
      "chart-table",
      "problem",
      block.from,
      "This chart has no table inside it. A chart is drawn from one table.",
      "Put a table with a header row between the opening and closing lines."
    );
    else if (!block.attrs.unit) add(
      "chart-unit",
      "problem",
      block.from,
      "This chart does not say what its numbers measure.",
      'Add the unit to the first line, for example `unit="days"`.'
    );
    if (block.attrs.type && !CHART_TYPES.includes(block.attrs.type)) add(
      "chart-type",
      "problem",
      block.from,
      `\`${block.attrs.type}\` is not a chart type. Choose one of: ${CHART_TYPES.join(", ")}.`,
      "Change `type=` in the first line of the chart."
    );
  }
  const callouts = parsed.blocks.filter((block) => block.syntax === "callout");
  const breaks = parsed.breaks.filter((item) => !enclosing(item.from));
  const scopes = tops.map((heading2, index) => ({ heading: heading2, from: heading2.to, to: tops[index + 1]?.from ?? source.length }));
  for (const heading2 of parsed.headings) {
    const inside = enclosing(heading2.from);
    if (!inside || inside.opaque || inside.close === null || heading2.level > 3) continue;
    if (heading2.level === 3 && structured) add(
      "heading-inside",
      "problem",
      heading2.from,
      `Headings inside a ${title(inside.role)} block must use \`####\`.`,
      "Change `###` to `####`.",
      { label: "Make it a sub-heading", changes: [{ from: heading2.from, to: heading2.from + 3, insert: "####" }] }
    );
    else if (heading2.level <= 2 && arranged) add(
      "heading-inside",
      "problem",
      heading2.from,
      `This ${heading2.level === 2 ? "slide title" : "section title"} sits inside the ${title(inside.role)} block that starts on line ${inside.open + 1}.`,
      `Move the closing \`${fenceText(inside)}\` line above this title.`
    );
  }
  for (const scope of scopes) {
    const bounds = [scope.from, ...breaks.filter((item) => item.from > scope.from && item.from < scope.to).flatMap((item) => [item.from, item.to]), scope.to];
    for (let part = 0; part < bounds.length; part += 2) {
      const from = bounds[part], to = bounds[part + 1];
      if (structured) {
        const claims = [
          ...parsed.headings.filter((heading2) => heading2.level === 3 && heading2.from >= from && heading2.from < to && !enclosing(heading2.from)),
          ...blocks.filter((block) => block.role === "claim" && usable(block) && !block.parent && block.from >= from && block.from < to)
        ].sort((a, b) => a.from - b.from);
        claims.forEach((claim, index) => {
          const heading2 = "level" in claim;
          if (scope.heading.level === 1) {
            if (heading2) add("claim-untitled", "problem", claim.from, "This claim has no slide title above it.", "Add a `## Slide title` line above the claim.");
            return;
          }
          const claimLine = lineOf(claim.from).from;
          const content3 = lines.some((line) => line.from >= from && line.from < claimLine && !blank(line) && !claims.some((other) => line.from >= other.from && line.from < (other.to ?? other.from + 1)) && !enclosing(line.from)?.opaque && !blocks.some((block) => block.opaque && block.open === line.index) && !(line.literal && /^\s*<!--/.test(line.text)));
          if (!index && !content3) return;
          add(
            "claim-extra",
            heading2 ? "tip" : "problem",
            claim.from,
            heading2 ? "This heading is shown inside the slide, not as its subtitle." : index ? "A slide has one claim, directly under its title. This is a second one." : "The claim must come directly under the slide title, before any other content.",
            heading2 ? "Use `####` for a heading inside the slide, or start a new slide with `##`." : "Keep one claim for this slide.",
            heading2 ? { label: "Make it a sub-heading", changes: [{ from: claim.from, to: claim.from + 3, insert: "####" }] } : void 0,
            "slides"
          );
        });
      }
      if (arranged) {
        const takeaways = [
          ...blocks.filter((block) => block.role === "takeaway" && usable(block) && !block.parent),
          ...callouts.filter((block) => !enclosing(block.from))
        ].filter((block) => block.from >= from && block.from < to).sort((a, b) => a.from - b.from);
        for (const extra of takeaways.slice(1)) add(
          "takeaway-extra",
          "problem",
          extra.from,
          "A slide has one takeaway. This is a second one.",
          "Keep one, or put a `---` line before this one to continue on another slide."
        );
      }
    }
  }
  const hidden = (line) => {
    const block = enclosing(line.from);
    return !!block && (block.opaque || block.role === "notes");
  };
  const keepEmpty = settings["slide-empty-slides"]?.value === "true";
  const CONTINUED = /\s*(?:[([]\s*(?:continued|cont(?:'d|d|\.)?)\s*[)\]]|[-:–—]\s*(?:continued|cont(?:'d|d|\.)?)|,?\s+continued|\s+cont(?:'d|d|\.))\s*$/i;
  let previousTitle = null, previousClaim = null, previousAttributes = false;
  for (const scope of scopes) {
    if (scope.heading.level !== 2) {
      previousTitle = null;
      previousClaim = null;
      continue;
    }
    const base = scope.heading.label.replace(CONTINUED, "").trim();
    const headingLine = lineOf(scope.heading.from);
    const attributes = /\{[^{}]*\}\s*$/.test(headingLine.text);
    if (arranged && base !== scope.heading.label && previousTitle && base.toLowerCase() === previousTitle.toLowerCase() && /^ {0,3}##\s/.test(headingLine.text) && !attributes && !previousAttributes) {
      const next = lines[headingLine.index + 1];
      const repeated = next && /^ {0,3}###\s/.test(next.text) && next.text === previousClaim;
      const end2 = repeated ? next : headingLine, newline = source.includes("\r\n") ? "\r\n" : "\n";
      const before = lines[headingLine.index - 1], after = lines[end2.index + 1];
      add(
        "title-continued",
        "tip",
        scope.heading.from,
        `This slide repeats the title "${base}" with "continued". A \`---\` line keeps the previous title and carries its claim over unless this slide supplies a different one.`,
        "Replace this heading with a line containing only `---`.",
        { label: "Use a slide break", changes: [{
          from: headingLine.from,
          to: end2.from + end2.text.length,
          insert: (before && !blank(before) ? newline : "") + "---" + (after && !blank(after) ? newline : "")
        }] }
      );
    }
    previousTitle = base;
    previousAttributes = attributes;
    const claim = parsed.headings.filter((h) => h.level === 3 && h.topLevel && h.from >= scope.from && h.from < scope.to && !enclosing(h.from)).at(-1);
    previousClaim = claim ? lineOf(claim.from).text : null;
    const body = lines.filter((line) => line.from >= scope.from && line.from < scope.to && !blank(line) && !enclosing(line.from)?.opaque && !blocks.some((block) => block.opaque && (block.open === line.index || block.close === line.index)));
    if (arranged && !keepEmpty && !body.length) add(
      "slide-empty",
      "tip",
      scope.heading.from,
      "This slide has only a title, so it is left out of the slides for now.",
      "Add a claim or content. To keep title-only slides, add `slide-empty-slides: true` to the settings at the top."
    );
    if (scope.heading.label.length > 95) add(
      "title-long",
      "tip",
      scope.heading.from,
      `This title is ${scope.heading.label.length} characters long and may not fit.`,
      "Shorten it and move the detail into the claim under it."
    );
    const breaks2 = new Set(parsed.breaks.filter((item) => !enclosing(item.from)).map((item) => item.from));
    const counts = [0];
    if (body.some((l) => /^\s*\|.*\bactual\b/i.test(l.text)) && !body.some((l) => breaks2.has(l.from))) {
      const evidence = body.filter((line) => !line.literal && !hidden(line) && !FENCE.test(line.text) && !["source", "sources", "comment"].includes(enclosing(line.from)?.role));
      const mismatch = evidenceMismatch(evidence, headingLine);
      if (mismatch) add(
        "evidence-mismatch",
        "tip",
        mismatch.line.from,
        mismatch.text,
        "Check that the text and the table describe the same measure and period."
      );
    }
    for (const line of body) {
      if (breaks2.has(line.from)) {
        counts.push(0);
        continue;
      }
      if (line.literal || FENCE.test(line.text) || hidden(line) || /^\s*\|[\s|:-]*$/.test(line.text)) continue;
      counts[counts.length - 1] += line.text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
    }
    const words = Math.max(...counts);
    if (words > 150) add(
      "slide-dense",
      "tip",
      scope.heading.from,
      `This slide has about ${words} words, which is a lot to read on one slide.`,
      "Split it with a `---` line, shorten the text, or move detail into presenter notes."
    );
    for (let index = 0; index < body.length; index++) {
      if (body[index].literal || !/^\s*\|/.test(body[index].text)) continue;
      let end2 = index;
      while (body[end2 + 1] && body[end2 + 1].index === body[end2].index + 1 && /^\s*\|/.test(body[end2 + 1].text)) end2++;
      const rows = end2 - index - 1, columns = body[index].text.trim().replace(/^\||\|$/g, "").split("|").length;
      const tableLines = body.slice(index, end2 + 1);
      const parent = enclosing(body[index].from);
      const plainWrap = parent?.role === "content-table" && !parent.parent && parent.open === body[index].index - 1 && parent.close === body[end2].index + 1 && /^:{3,}\s*content-table\s*$/.test(lines[parent.open].text);
      const safe = structured && rows >= 2 && rows <= 500 && columns >= 2 && columns <= 6 && (!parent || plainWrap) && tableLines.every((l) => /^\|.*\|\s*$/.test(l.text) && l.text.trim().split("|").length === columns + 2) && /^\|(?:\s*:?-{3}:?\s*\|)+\s*$/.test(tableLines[1].text) && !/[{^]/.test(body[index].text) && !/^\s*:(?!:)/.test(lines[body[end2].index + 1]?.text || "");
      const fit = measured.some((f) => f.code === "rendered-fit" && f.from === scope.heading.from);
      if (!parent?.attrs["split-after"] && (rows > 10 || columns > 6 || safe && (fit || tableLines.reduce((n, l) => n + l.text.length, 0) > 600))) {
        add(
          "table-dense",
          "tip",
          body[index].from,
          `This table has ${rows} rows and ${columns} columns, which may be hard to read on a slide.`,
          safe ? "Preview a row split. The reading document keeps one table." : "Inspect the projected table or choose a full-width slide.",
          void 0,
          "slides"
        );
        if (safe) findings.at(-1).splitTable = {
          rows,
          from: body[index].from,
          to: body[end2].from + body[end2].text.length,
          opener: plainWrap ? { from: parent.from, to: parent.from + lines[parent.open].text.length } : null
        };
      }
      index = end2;
    }
  }
  const end = parsed.exportEnd?.from ?? source.length;
  const excluded = blocks.filter((block) => block.opaque || ["source", "sources", "comment", "notes"].includes(block.role));
  const visible = (line) => line.from >= settingsEnd && line.from < end && !line.literal && !excluded.some((block) => line.from >= block.from && line.from <= block.to);
  const content2 = lines.filter(visible);
  for (const { line, other, message } of evidenceReview(content2, blocks.filter((b) => b.role === "chart"))) {
    const existing = findings.find((f) => f.code === "evidence-mismatch" && f.from === line.from);
    if (existing) existing.related = other.from;
    else {
      add("evidence-mismatch", "tip", line.from, message, "Check that these refer to the same period and scope.");
      findings.at(-1).related = other.from;
    }
  }
  const ids = /* @__PURE__ */ new Map();
  for (const line of content2) {
    if (!/^ {0,3}#{1,6} /.test(line.text)) continue;
    const id = /\{(?:[^{}]*\s)?#([\w:.-]+)(?:\s[^{}]*)?\}\s*$/.exec(line.text)?.[1];
    if (!id) continue;
    if (!ids.has(id)) {
      ids.set(id, line);
      continue;
    }
    const earlier = ids.get(id);
    add(
      "duplicate-target",
      "tip",
      line.from,
      "Two headings share the link #" + id + " (first on line " + (earlier.index + 1) + ").",
      "Give the second heading a different link and check any references to it."
    );
    findings.at(-1).related = earlier.from;
  }
  return findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "problem" ? -1 : 1) || a.from - b.from);
}
function checkSummary(findings) {
  const problems = findings.filter((item) => item.severity === "problem").length, tips = findings.length - problems;
  return { problems, tips, label: problems ? `${problems} to fix` : tips ? `${tips} ${tips === 1 ? "tip" : "tips"}` : "No problems" };
}

// src/story-model.mjs
function storyHeadings(parsed) {
  const blocks = [...parsed.blocks, ...parsed.unfinished].sort((a, b) => a.from - b.from);
  let index = 0, end = 0;
  return parsed.headings.filter((h) => {
    if (!h.topLevel || h.level > 3) return false;
    while (blocks[index]?.from < h.from) end = Math.max(end, blocks[index++].to);
    return h.from >= end;
  });
}
function storyModel(source, org = false) {
  const parsed = structure(source, org);
  const blocks = [...parsed.blocks, ...parsed.unfinished];
  const outside = (item) => !blocks.some((b) => item.from > b.from && item.from < b.to);
  const headings = storyHeadings(parsed);
  const nodes = [], roots = [], stack = [];
  for (const heading2 of headings) {
    while (stack.length && stack.at(-1).level >= heading2.level) stack.pop().end = heading2.from;
    const parent = stack.at(-1) || null;
    const node = {
      ...heading2,
      end: source.length,
      parent,
      children: [],
      kind: ["section", "slide", "claim"][heading2.level - 1]
    };
    (parent ? parent.children : roots).push(node);
    nodes.push(node);
    stack.push(node);
  }
  let slide = 0;
  for (const node of nodes) {
    if (node.kind === "slide") node.number = ++slide;
    node.continuations = parsed.breaks.filter((b) => b.from > node.from && b.from < node.end && outside(b)).length;
    const claims = parsed.blocks.filter((b) => b.role === "claim" && b.from > node.from && b.to <= node.end && !blocks.some((outer) => outer !== b && b.from > outer.from && b.to <= outer.to));
    node.hasBlockClaim = claims.length > 0;
    if (node.kind === "slide") {
      node.claims = [...node.children.filter((c) => c.kind === "claim"), ...claims.map((b) => ({
        ...b,
        kind: "claim",
        block: true,
        parent: node,
        end: b.to,
        children: [],
        label: source.slice(b.startEnd, b.endFrom).trim()
      }))].sort((a, b) => a.from - b.from);
      node.takeaways = parsed.blocks.filter((b) => b.role === "takeaway" && b.from > node.from && b.to <= node.end && !blocks.some((outer) => outer !== b && b.from > outer.from && b.to <= outer.to && ["notes", "source", "sources", "agent-comment", "comment"].includes(outer.role))).sort((a, b) => a.from - b.from).map((b) => ({
        ...b,
        kind: "takeaway",
        block: true,
        parent: node,
        end: b.to,
        children: [],
        label: source.slice(b.startEnd, b.endFrom ?? b.to).replace(b.syntax === "callout" ? /^ {0,3}>[ \t]?/gm : /$^/, "").trim()
      }));
      let body = source.slice(node.to, node.end);
      for (const claim of [...node.claims].reverse())
        body = body.slice(0, claim.from - node.to) + body.slice(claim.to - node.to);
      node.empty = !body.trim();
    }
  }
  return {
    nodes,
    roots,
    sections: nodes.filter((n) => n.kind === "section"),
    slides: nodes.filter((n) => n.kind === "slide"),
    unfinished: parsed.unfinished
  };
}
function titleRange(source, node, org = false) {
  if (node.block) {
    const raw2 = source.slice(node.startEnd, node.endFrom ?? node.to), value = raw2.trim();
    if (node.syntax === "callout") {
      const lines = [...raw2.matchAll(/(?:^|\n) {0,3}>[ \t]?([^\r\n]*)/g)].filter((m) => m[1].trim());
      if (lines.length !== 1) throw Error("Edit this multiline takeaway in source view.");
      const match = lines[0], text = match[1].trim();
      const from2 = node.startEnd + match.index + match[0].length - match[1].length + match[1].indexOf(text);
      return { from: from2, to: from2 + text.length, text };
    }
    if (!value || /[\r\n]/.test(value)) throw Error(`Edit this multiline ${node.kind} block in source view.`);
    const from = node.startEnd + raw2.indexOf(value);
    return { from, to: from + value.length, text: value };
  }
  const raw = source.slice(node.from, node.to);
  const prefix = (org ? /^(\*+[ \t]+)(?:(?:TODO|DONE|NEXT|WAITING|CANCELLED)[ \t]+)?(?:\[#[A-Z0-9]\][ \t]+)?/ : /^ {0,3}#{1,6}[ \t]+/).exec(raw)?.[0] || "";
  let body = raw.slice(prefix.length), suffix = "";
  if (!org && !prefix) {
    const setext = /\r?\n[ \t]*[=-]+[ \t]*\r?$/.exec(body);
    if (!setext) throw Error("This heading must be edited in source view.");
    suffix = setext[0];
    body = body.slice(0, -suffix.length);
  } else {
    const tail = (org ? /(?:[ \t]+:[\w@#%:]+:)?[ \t]*\r?$/ : /(?:[ \t]+#+)?[ \t]*\r?$/).exec(body)?.[0] || "";
    suffix = tail;
    body = body.slice(0, body.length - tail.length);
  }
  if (!org) {
    const attrs = /[ \t]+\{[^{}\r\n]*\}[ \t]*$/.exec(body)?.[0] || "";
    suffix = attrs + suffix;
    body = body.slice(0, body.length - attrs.length);
  }
  if (/[\r\n]/.test(body)) throw Error("This multiline heading must be edited in source view.");
  return { from: node.from + prefix.length, to: node.to - suffix.length, text: body };
}
function join(left, right, eol) {
  if (!left || !right) return left + right;
  const trailing = left.match(/(?:\r?\n)*$/)[0];
  const count = (trailing.match(/\n/g) || []).length;
  return left + eol.repeat(Math.max(0, 2 - count)) + right;
}
function moveStory(source, from, target, placement = "before", org = false) {
  const model = storyModel(source, org), node = model.nodes.find((n) => n.from === from);
  const other = model.nodes.find((n) => n.from === target);
  if (!node || !other || node.kind === "claim") throw Error("Select a section or slide to move.");
  if (!["before", "after", "inside", "start"].includes(placement)) throw Error("Unknown move position.");
  if (["inside", "start"].includes(placement) ? node.kind !== "slide" || other.kind !== "section" : node.kind !== other.kind)
    throw Error("Move sections beside sections, or slides beside slides / into sections.");
  const destination = placement === "start" ? other.children.find((n) => n.kind === "slide")?.from ?? other.end : placement === "before" ? other.from : other.end;
  if (destination >= node.from && destination <= node.end) return null;
  if (model.unfinished.length) throw Error("Close the unfinished Markdown/Org block before moving slides.");
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const chunk = source.slice(node.from, node.end);
  let start, end, insert, anchor;
  if (destination < node.from) {
    start = destination;
    end = node.end;
    insert = join(chunk, source.slice(destination, node.from), eol);
    anchor = start;
  } else {
    start = node.from;
    end = destination;
    const between = source.slice(node.end, destination);
    insert = join(between, chunk, eol);
    anchor = start + insert.length - chunk.length;
  }
  if (end < source.length) insert = join(insert, source.slice(end), eol).slice(0, -source.slice(end).length);
  const result = source.slice(0, start) + insert + source.slice(end);
  const identities = (m) => m.nodes.map((n) => `${n.level}:${n.label}`).sort();
  if (JSON.stringify(identities(model)) !== JSON.stringify(identities(storyModel(result, org))))
    throw Error("This move changes how Markdown/Org blocks are parsed. Close any unfinished block and retry in source view.");
  return { changes: { from: start, to: end, insert }, anchor };
}
function moveDestinations(model, from, query = "") {
  const source = model.nodes.find((n) => n.from === from);
  if (!source || !["slide", "section"].includes(source.kind)) return [];
  const normalize = (value) => value.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLocaleLowerCase();
  const phrase = normalize(query).trim().replace(/\s+/g, " ");
  const terms = phrase.split(" ").filter(Boolean);
  const rank = (target) => normalize(target.label).includes(phrase) ? 2 : normalize(`${target.context} ${target.claim}`).includes(phrase) ? 1 : 0;
  const sectionName = (node) => `Section ${model.sections.indexOf(node) + 1}: ${node.label}`;
  return model.nodes.filter((n) => n.from !== from && (n.kind === "section" || source.kind === "slide" && n.kind === "slide")).map((node) => {
    const label2 = node.kind === "section" ? sectionName(node) : `${node.number}. ${node.label}`;
    const context = node.kind === "section" ? `${node.children.filter((n) => n.kind === "slide").length} slides` : node.parent ? sectionName(node.parent) : "No section";
    const claim = (node.claims || []).map((c) => c.label).join(" / ");
    return {
      from: node.from,
      kind: node.kind,
      label: label2,
      context,
      claim,
      placements: source.kind === "slide" && node.kind === "section" ? [["start", "At start of section"], ["inside", "At end of section"]] : [["before", `Before this ${node.kind}`], ["after", `After this ${node.kind}`]]
    };
  }).filter((target) => terms.every((term) => normalize(`${target.label} ${target.context} ${target.claim}`).includes(term))).sort((a, b) => rank(b) - rank(a));
}
function adjacentMove(source, from, direction, org = false) {
  const model = storyModel(source, org), node = model.nodes.find((n) => n.from === from);
  if (!node) return null;
  const siblings = (node.parent?.children || model.roots).filter((n) => n.kind === node.kind);
  const next = siblings[siblings.indexOf(node) + direction];
  return next ? moveStory(source, from, next.from, direction < 0 ? "before" : "after", org) : null;
}
function insertStory(source, position, kind, org = false, fields = {}) {
  if (!["section", "slide"].includes(kind)) throw Error("Unknown story item.");
  const model = storyModel(source, org);
  if (model.unfinished.length) throw Error("Close the unfinished block before inserting a story item.");
  let node = model.nodes.findLast((n) => n.from <= position);
  while (node && node.level > (kind === "section" ? 1 : 2)) node = node.parent;
  const at = node?.end ?? source.length, eol = source.includes("\r\n") ? "\r\n" : "\n";
  const heading2 = (org ? "*" : "#").repeat(kind === "section" ? 1 : 2);
  const title2 = fields.title ?? (kind === "section" ? "New section" : "New slide");
  const claim = fields.claim ?? "";
  if (!title2.trim() || /[\r\n\u0000]/.test(title2 + claim)) throw Error("Use a nonempty title and single-line title / claim.");
  const content2 = heading2 + " " + title2.trim() + eol + eol + (kind === "slide" && claim.trim() ? (org ? "*** " : "### ") + claim.trim() + eol + eol : "");
  const prefix = join(source.slice(0, at), content2, eol).slice(at);
  return { changes: { from: at, insert: prefix }, anchor: at + prefix.length - content2.length };
}
function insertClaim(source, node, org = false) {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lineEnd2 = source.indexOf("\n", node.to);
  let at = lineEnd2 < 0 ? source.length : lineEnd2 + 1;
  if (org) {
    const metadata = /^(?:(?:SCHEDULED|DEADLINE|CLOSED):[^\n]*\n)*(?:[ \t]*:PROPERTIES:[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*:END:[ \t]*(?:\r?\n|$))?/i.exec(source.slice(at))?.[0] || "";
    at += metadata.length;
  }
  const prefix = (at === source.length && !source.endsWith("\n") ? eol : "") + eol;
  return { changes: { from: at, insert: prefix + (org ? "*** " : "### ") + "Main claim" + eol + eol }, anchor: at + prefix.length };
}

// src/story-bridge.mjs
function storyRequest(request) {
  const { source, org = false, action = "model" } = request;
  if (typeof source !== "string" || Buffer.byteLength(source) > 2 * 1024 * 1024 || source.includes("\0")) throw Error("Invalid or oversized source");
  if (action === "check") {
    const findings = checkDeck(source, org).map(({ from: from2, fix, ...finding }) => ({ ...finding, ...fix ? { suggestedFix: fix.label } : {} }));
    return { ...checkSummary(findings), findings };
  }
  const utf = [0], chars = new Uint32Array(source.length + 1);
  let at = 0, count = 0;
  for (const char of source) {
    at += char.length;
    utf.push(at);
    count++;
    chars[at] = count;
  }
  const position = (value) => {
    if (!Number.isSafeInteger(value) || value < 0 || value >= utf.length) throw Error("Invalid source position");
    return utf[value];
  };
  const model = storyModel(source, org);
  const field2 = (node2) => ({ from: chars[node2.from], to: chars[node2.to], end: chars[node2.end], kind: node2.kind, label: node2.label });
  const serialize = () => ({ nodes: model.nodes.filter((n) => n.kind !== "claim").map((node2) => ({
    ...field2(node2),
    parent: node2.parent ? chars[node2.parent.from] : null,
    number: node2.number || null,
    title: titleRange(source, node2, org).text,
    empty: !!node2.empty,
    continuations: node2.continuations,
    claims: (node2.claims || []).map(field2),
    takeaways: (node2.takeaways || []).map(field2)
  })), sections: model.sections.length, slides: model.slides.length, unfinished: model.unfinished.length });
  if (action === "model") return serialize();
  const from = position(request.from ?? 0);
  if (action === "destinations") return { destinations: moveDestinations(model, from, request.query || "").map((item) => ({ ...item, from: chars[item.from] })) };
  let change;
  const node = model.nodes.find((n) => n.from === from);
  if (action === "move") change = moveStory(source, from, position(request.target), request.placement, org);
  else if (action === "adjacent") {
    if (![-1, 1].includes(request.direction)) throw Error("Invalid move direction");
    change = adjacentMove(source, from, request.direction, org);
  } else if (action === "insert") change = insertStory(source, from, request.kind, org, { title: request.title, claim: request.claim });
  else if (action === "claim") {
    if (!node || node.kind !== "slide" || node.claims.length) throw Error("Choose a slide without a claim");
    change = insertClaim(source, node, org);
  } else if (action === "edit") {
    const candidates = [...model.nodes, ...model.slides.flatMap((n) => [...n.claims.filter((c) => c.block), ...n.takeaways])];
    const item = candidates.find((n) => n.from === from && (!request.kind || n.kind === request.kind));
    if (!item) throw Error("This story item changed; refresh before editing");
    if (typeof request.text !== "string" || !request.text.trim() || /[\r\n\0]/.test(request.text)) throw Error("Enter one nonempty line");
    const range = titleRange(source, item, org);
    change = { changes: { from: range.from, to: range.to, insert: request.text }, anchor: item.from };
  } else throw Error("Unknown Story operation");
  if (!change) return { change: null };
  return {
    change: { from: chars[change.changes.from], to: chars[change.changes.to ?? change.changes.from], insert: change.changes.insert },
    // The new anchor may be past the old document length after insertion.
    anchor: [...(source.slice(0, change.changes.from) + change.changes.insert + source.slice(change.changes.to ?? change.changes.from)).slice(0, change.anchor)].length
  };
}

// src/story-cli.mjs
var input = "";
process.stdin.setEncoding("utf8");
try {
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 16 * 1024 * 1024) throw Error("Story request too large");
  }
  process.stdout.write(JSON.stringify(storyRequest(JSON.parse(input))));
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
