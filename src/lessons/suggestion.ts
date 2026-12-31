// 与私有服务端 hasSuggestion 的声明过滤保持一致。原文仅通过现有提交动作发送。
export function hasSuggestion(text: string) {
  if (text.length > 1024) return false
  const compact = text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '')
  // 地点可以放在动词前后。只在剩余文字也是完成声明时拒绝，提交仍用原文。
  const withoutPlace = compact.replace(/(?:在|到)(?:草稿纸|答题卡|答题纸|纸|本子|试卷)(?:上面|上)?/gu, '')
  // 宾语既可前置，也可跟在动词之后。语气词只随完成声明一起过滤。
  const subject = '(?:本人|我)?(?:已经|已)?'
  const object = '(?:本题|此题|建议|答案|想法|任务)'
  const action = '(?:填写|写|作答|答题|答|做题|做|提交|完成)(?:完毕|完成|完|好)?'
  const tone = '[了啦呀啊哦呢哟喽哈]*'
  const declaration = new RegExp(`${subject}(?:(?:把|将)?${object}${subject})?${action}${tone}(?:${object}${tone})?`, 'gu')
  return withoutPlace.replace(declaration, '').length > 0
}
