export interface FileEntry {
    name: string;
    isFolder: boolean;
    // 后缀, 不含点
    ext: string;
    // 绝对路径
    path: string;
    // 字节数, 文件夹为 0
    size: number;
}