// pinyin —— 汉字的拼音，供搜索用。浏览器的中文排序本来就按拼音，只要记住每个音节
// 从哪个字开始，就能查出任何一个字的读音。表由 GB2312 的 6763 个常用字算出，
// 除了 lü 与 nü（排序里和 lu、nu 混在一起）全部对得上。

const FIRST =
    "a吖ai哎an安ang肮ao凹ba八bai掰ban扳bang邦bao勹bei卑ben奔beng崩bi逼bian边biao灬bie憋bin玢bing冫bo拨bu逋ca嚓cai猜can参cang仓cao操ce册cen岑ceng噌cha叉chai拆chan觇chang伥chao抄che车chen抻cheng柽chi吃chong充chou抽chu出chuai揣chuan巛chuang疮chui吹chun春chuo踔ci呲cong匆cou凑cu粗cuan汆cui崔cun村cuo搓da哒dai呆dan丹dang当dao刀de得deng灯di氐dia嗲dian掂diao刁die爹ding丁diu丢dong东dou都du嘟duan端dui堆dun吨duo多e婀ei诶en恩er儿fa发fan帆fang匚fei飞fen分feng丰fou缶fu夫ga旮gai该gan甘gang冈gao皋ge戈gei给gen根geng庚gong工gou勾gu估gua瓜guai乖guan关guang光gui归gun丨guo呙ha哈hai咳han顸hang夯hao蒿he诃hei黑hen痕heng亨hong轰hou侯hu乎hua花huai怀huan欢huang肓hui灰hun昏huo耠ji丌jia加jian戋jiang江jiao艽jie阶jin巾jing京jiong冂jiu纠ju居juan娟jue噘jun军ka咔kai开kan刊kang康kao尻ke苛ken肯keng吭kong空kou抠ku刳kua夸kuai蒯kuan宽kuang匡kui亏kun坤kuo扩la垃lai来lan兰lang啷lao捞le仂lei勒leng塄li哩lia俩lian奁liang良liao撩lie咧lin拎ling伶liu溜long龙lou娄lu噜luan娈lve掠lun抡luo罗ma妈mai埋man颟mang邙mao猫me么mei没men门meng虻mi咪mian宀miao喵mie乜min民ming名miu谬mo摸mou哞mu毪na拿nai乃nan囡nang囔nao孬ne疒nei馁nen恁neng能ng嗯ni妮nian拈niang娘niao鸟nie捏nin您ning宁niu妞nong农nou耨nu奴nuan暖nve疟nuo挪o喔ou讴pa趴pai拍pan潘pang乓pao抛pei呸pen喷peng怦pi丕pian偏piao剽pie氕pin姘ping乒po钋pou剖pu仆qi七qia掐qian千qiang呛qiao悄qie且qin亲qing青qiong邛qiu丘qu区quan悛que炔qun逡ran蚺rang禳rao娆re惹ren人reng扔ri日rong戎rou柔ru如ruan阮rui蕤run闰ruo若sa仨sai塞san三sang桑sao搔se色sen森seng僧sha杀shai筛shan山shang伤shao捎she奢shei谁shen申sheng升shi尸shou收shu书shua刷shuai衰shuan闩shuang双shui水shun吮shuo说si厶song忪sou嗖su苏suan狻sui虽sun孙suo唆ta他tai胎tan坍tang汤tao涛te忑teng疼ti剔tian天tiao佻tie帖ting厅tong通tou偷tu凸tuan湍tui推tun吞tuo乇wa挖wai歪wan弯wang尢wei危wen温weng翁wo挝wu乌xi夕xia呷xian仙xiang乡xiao枭xie些xin心xing星xiong凶xiu休xu吁xuan轩xue削xun勋ya丫yan恹yang央yao幺ye掖yi一yin因ying应yo哟yong佣you优yu纡yuan鸢yue曰yun晕za匝zai灾zan糌zang赃zao遭ze则zei贼zen怎zeng增zha扎zhai斋zhan沾zhang张zhao钊zhe蜇zhen贞zheng争zhi之zhong中zhou州zhu朱zhua抓zhuai拽zhuan专zhuang妆zhui隹zhun肫zhuo拙zi孜zong宗zou邹zu租zuan钻zui嘴zun尊zuo嘬";

/** 上面查不出的 lü、nü，以及常用多音字的另一读 */
const ALSO =
    "率绿滤律虑旅履铝屡缕吕侣氯驴lv女nv率shuai长chang重chong行hang调tiao角jue弹tan校jiao得dei地di还huan乐yue曾zeng薄bo朝zhao伺si粘nian曝bao传zhuan降xiang奇ji塞se都du纤qian泊bo咳ke单chan累lei";

const HAN = /\p{Script=Han}/u;
const order = new Intl.Collator("zh-Hans-CN");

let first: { syllable: string; char: string }[] | undefined;
let also: Map<string, string[]> | undefined;
const known = new Map<string, readonly string[]>();
const NONE: readonly string[] = [];

function look(char: string): readonly string[] {
    first ??= Array.from(
        FIRST.matchAll(/([a-z]+)(\p{Script=Han})/gu),
        ([, syllable, char]) => ({ syllable: syllable!, char: char! }),
    );
    if (!also) {
        also = new Map();
        for (const [, chars, syllable] of ALSO.matchAll(
            /(\p{Script=Han}+)([a-z]+)/gu,
        ))
            for (const each of chars!)
                also.set(each, [...(also.get(each) ?? []), syllable!]);
    }
    let low = 0;
    let high = first.length - 1;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (order.compare(first[middle]!.char, char) <= 0) low = middle;
        else high = middle - 1;
    }
    return [first[low]!.syllable, ...(also.get(char) ?? NONE)];
}

/** 一个字的读音，常用的在前，ü 写作 v；不是汉字时为空 */
export function pinyin(char: string): readonly string[] {
    const hit = known.get(char);
    if (hit) return hit;
    const found = HAN.test(char) ? look(char) : NONE;
    known.set(char, found);
    return found;
}
