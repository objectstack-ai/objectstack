/**
 * 简体中文 (zh-Hans) — the lazy `list-fields` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/zh-Hans.ts`, holding only
 * the `list.newField` group, which `./index.ts` deep-merges into an i18next
 * instance when a list that offers creating a field mounts.
 * `./index.ts` says what the namespace is, why it is lazy, and which gates
 * read this file.
 *
 * ⛔ Keep the declaration `const zh = { … }` and `export default zh`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const zh = {
  list: {
    newField: {
      entry: '新建字段',
      forEveryone: '对所有人生效',
      mark: '未保存',
      separator: '、',
      result: '新字段：{{fields}}',
      unsaved: '未保存：新字段「{{fields}}」。保存后所有人都能看到。',
      unsavedOwn: '列会加到你自己的视图「{{view}}」。',
      saved: '已保存，所有人都可以使用字段「{{fields}}」了。',
      savedOffRecordPage: '已保存，所有人都可以使用字段「{{fields}}」了。记录页是单独设计的，需要另外添加。',
      takenSince: '这个对象现在已有名为「{{name}}」的字段，没有覆盖它。',
      ownViewGone: '你自己的视图「{{view}}」已经不在了，这一列没有加进去。',
      name: '名称',
      description: '说明（可选）',
      descriptionPlaceholder: '这个字段填什么',
      type: '类型',
      options: '选项',
      optionName: '选项名称',
      optionColor: '「{{name}}」的颜色',
      addOption: '添加选项',
      removeOption: '删除「{{name}}」',
      moveOption: '调整「{{name}}」的顺序',
      add: '添加',
      needsName: '请填写名称。',
      needsOption: '请至少添加一个选项。',
      optionTwice: '有两个选项都叫「{{name}}」。',
      exists: '这个列表已经显示了名为「{{name}}」的字段。请换一个名称。',
      existsHidden: '已有名为「{{name}}」的字段，这个列表没有显示它。',
      show: '在这个列表里显示',
      systemName: '系统名称',
      systemNameHint: '只能用小写字母、数字和下划线，以后不能修改。',
      systemNameTaken: '这个系统名称已被别的字段使用。',
      moreTypes: '要关联其他记录，或者用别的类型？',
      openSettings: '到对象设置里新建',
      ownView: '你打开的是自己的视图：字段对所有人生效，列只加到这个视图。',
      checking: '正在检查这个视图能否修改…',
      objectNotWritable: '这个对象所在的包不能修改，不能在这里新建字段。',
      objectPendingDraft: '这个对象在应用工作室里有还没发布的修改。请先在那里发布或放弃，再回来新建字段。',
      types: {
        text: '文本',
        textarea: '长文本',
        number: '数字',
        currency: '货币',
        percent: '百分比',
        date: '日期',
        datetime: '日期和时间',
        boolean: '勾选框',
        select: '单选',
        multiselect: '多选',
        user: '人员',
        email: '邮箱',
        phone: '电话',
        url: '链接',
      },
      colors: {
        gray: '灰色',
        red: '红色',
        orange: '橙色',
        yellow: '黄色',
        green: '绿色',
        blue: '蓝色',
        indigo: '靛蓝色',
        purple: '紫色',
        pink: '粉色',
      },
    },
  },
};

export default zh;
