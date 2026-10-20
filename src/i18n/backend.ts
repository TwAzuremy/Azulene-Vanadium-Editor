import {BackendModule, ReadCallback} from "i18next";
import {langApi} from "@api/lang.ts";

const Backend: BackendModule = {
    type: "backend",
    init() {},
    read(language: string, _namespace: string, callback: ReadCallback) {
        langApi.get(language)
            .then((result) => {
                console.log(result);
                callback(null, result)
            })
            .catch((err) => callback(err, null));
    },
}

export default Backend;